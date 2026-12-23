"""Every API call is refused unless it is explicitly allowed (ALL-007, ALL-008, ALL-009)."""

import re

from django.test import Client

from people.access import SignedIn
from people.models import RoleGrant, Staff
from people.permissions import PERMISSIONS, Role
from restroflow.api import api

from .helpers import ApiTestCase, make_staff

PUBLIC = {
    ("GET", "/session"),
    ("POST", "/setup"),
    ("POST", "/sign-in"),
    ("POST", "/password/forgot"),
    ("POST", "/password/reset"),
}
ANY_STAFF = {("POST", "/sign-out"), ("POST", "/me/password"), ("PUT", "/me"), ("GET", "/pulse"), ("GET", "/alerts")}
# Every other call, by the permission that opens it. Where several are named, any one is enough.
GUARDED = {
    "manage_team": [
        "GET /team", "POST /team", "PUT /team/{int:member_id}", "POST /team/{int:member_id}/password",
        "POST /team/{int:member_id}/switch-off", "POST /team/{int:member_id}/switch-on",
    ],
    "edit_roles": ["GET /roles", "PUT /roles/{role}", "GET /emergency", "POST /emergency", "POST /emergency/end"],
    "view_audit_log": ["GET /audit"],
    "edit_restaurant": ["GET /restaurant", "PUT /restaurant", "GET /backups/last"],
    "edit_service_settings": ["GET /service-settings", "PUT /service-settings"],
    "manage_menu": [
        "GET /menu/edit", "POST /menu/categories", "PUT /menu/categories/{int:category_id}",
        "POST /menu/categories/{int:category_id}/remove", "PUT /menu/order", "PUT /menu/categories/{int:category_id}/order",
        "POST /menu/dishes", "PUT /menu/dishes/{int:dish_id}", "POST /menu/dishes/{int:dish_id}/remove",
        "PUT /menu/dishes/{int:dish_id}/photo", "POST /menu/dishes/{int:dish_id}/photo/remove",
    ],
    "manage_menu edit_restaurant": ["GET /menu/qr.svg"],
    "take_orders manage_menu": ["GET /menu"],
    "mark_availability": ["GET /dishes", "PUT /dishes/{int:dish_id}/availability"],
    "take_orders watch_service manage_tables": ["GET /tables"],
    "manage_tables": [
        "POST /tables", "PUT /tables/{int:table_id}", "POST /tables/{int:table_id}/remove", "POST /tables/{int:table_id}/block",
        "POST /tables/{int:table_id}/unblock", "POST /tables/assign",
    ],
    "manage_tables manage_orders watch_service": ["GET /waiters"],
    "take_orders watch_service manage_orders": ["GET /orders", "GET /orders/{int:order_id}"],
    "take_orders": ["POST /orders", "POST /orders/{int:order_id}/ask-to-cancel", "GET /reports/mine"],
    "take_orders manage_orders": [
        "POST /orders/{int:order_id}/send", "POST /orders/{int:order_id}/serve", "POST /orders/{int:order_id}/ask-bill",
        "POST /orders/{int:order_id}/cancel",
    ],
    "manage_orders": [
        "POST /orders/{int:order_id}/cancel-dishes", "POST /orders/{int:order_id}/waiter", "POST /orders/{int:order_id}/table",
    ],
    "watch_service": ["GET /today"],
    "work_kitchen": ["GET /kitchen", "POST /kitchen/tickets/{int:ticket_id}/move", "POST /kitchen/lines/{int:line_id}/move"],
    "work_kitchen manage_orders": ["GET /kitchen/tickets/{int:ticket_id}", "GET /kitchen/tickets/{int:ticket_id}/slip.pdf"],
    "take_payments": [
        "GET /billing", "POST /orders/{int:order_id}/bill", "POST /bills/{int:bill_id}/take-over", "PUT /bills/{int:bill_id}",
        "POST /bills/{int:bill_id}/issue", "POST /bills/{int:bill_id}/payments",
        "GET /till", "POST /till/open", "POST /till/cash", "POST /till/count",
    ],
    "take_payments cancel_bills": ["POST /bills/{int:bill_id}/cancel"],
    "take_payments see_sales": [
        "GET /bills", "GET /bills/{int:bill_id}", "GET /bills/{int:bill_id}/invoice.pdf", "GET /refunds/{int:refund_id}/credit-note.pdf",
    ],
    "give_discounts": ["POST /bills/{int:bill_id}/discounts", "POST /bills/{int:bill_id}/discounts/{int:discount_id}/remove"],
    "give_refunds": ["POST /bills/{int:bill_id}/refunds"],
    "take_orders take_payments approve_requests": [
        "GET /approvals/mine", "GET /approvers", "POST /approvals/{int:approval_id}/withdraw",
    ],
    "approve_requests": [
        "GET /approvals", "POST /approvals/{int:approval_id}/decide", "POST /me/pin", "POST /tills/counts/{int:count_id}/decide",
        "GET /refund-limit", "POST /refund-limit/ask",
    ],
    "approve_requests see_sales": ["GET /tills", "GET /days", "GET /days/{day}"],
    "take_payments approve_requests see_sales": ["GET /tills/{int:shift_id}/report.pdf"],
    "close_day": ["POST /days/{day}/close", "POST /days/{day}/ask-to-reopen"],
    "see_sales": ["GET /reports/sales", "GET /reports/orders"],
    "edit_money_rules": ["GET /money-rules", "PUT /money-rules", "PUT /money-rules/people/{int:staff_id}"],
}  # fmt: skip
GUARDED = {tuple(call.split(" ")): tuple(who.split(" ")) for who, calls in GUARDED.items() for call in calls}

# Who starts with what. Read this table before you change it: it is the whole security policy on one page.
STARTING = {
    Role.OWNER: "manage_team edit_roles edit_restaurant view_audit_log watch_service approve_requests see_sales edit_money_rules",
    Role.MANAGER: "manage_team watch_service take_orders manage_orders manage_tables manage_menu mark_availability "
    "edit_service_settings give_discounts give_refunds cancel_bills approve_requests close_day see_sales",
    Role.CASHIER: "watch_service take_orders take_payments give_discounts give_refunds",
    Role.WAITER: "take_orders",
    Role.CHEF: "work_kitchen mark_availability",
    Role.KITCHEN: "work_kitchen mark_availability",
}


def operations():
    for _, router in api._routers:
        for path, view in router.path_operations.items():
            for operation in view.operations:
                for method in operation.methods:
                    gate = operation.auth_callbacks[0] if operation.auth_callbacks else None
                    yield (method, path), gate


class GateTests(ApiTestCase):
    def test_every_call_is_on_exactly_one_list(self):
        found = dict(operations())
        self.assertEqual(set(found), PUBLIC | ANY_STAFF | set(GUARDED))
        for key, gate in found.items():
            if key in PUBLIC:
                self.assertIsNone(gate, key)
            else:
                self.assertIsInstance(gate, SignedIn, key)
                self.assertEqual(set(gate.any_of), set(GUARDED.get(key, ())), key)

    def paths(self):
        spare = Staff.objects.filter(username="spare").first() or make_staff(Role.CHEF, "spare")
        for (method, path), any_of in GUARDED.items():
            path = path.replace("{int:member_id}", str(spare.id)).replace("{role}", "waiter").replace("{day}", "2026-01-05")
            yield method.lower(), re.sub(r"{int:\w+}", "987654", path).lstrip("/"), any_of

    def test_each_role_reaches_only_what_it_was_granted(self):
        for role in Role:
            granted = set(RoleGrant.objects.filter(role=role).values_list("permission", flat=True))
            client = self.client_for(role)
            for method, path, any_of in self.paths():
                with self.subTest(role=role, call=f"{method} {path}"):
                    response = self.call(client, method, path)
                    refused = response.status_code == 403 and response.json()["code"] == "not_allowed"
                    self.assertEqual(refused, not granted & set(any_of), response.content)

    def test_signed_out_people_reach_nothing(self):
        for method, path, _ in [*self.paths(), ("post", "sign-out", None), ("post", "me/password", None), ("put", "me", None)]:
            with self.subTest(path=path):
                self.assertEqual(self.call(Client(), method, path).status_code, 401)

    def test_starting_grants(self):
        held = {(g.role, g.permission) for g in RoleGrant.objects.all()}
        self.assertEqual(held, {(role, code) for role, codes in STARTING.items() for code in codes.split()})
        for role, code in held:
            self.assertIn(role, PERMISSIONS[code].allowed, code)
        for code, permission in PERMISSIONS.items():
            self.assertLessEqual({(role, code) for role in permission.locked}, held)

    def test_a_grant_the_role_may_not_hold_is_ignored(self):
        RoleGrant.objects.create(role=Role.WAITER, permission="edit_roles")
        self.assertEqual(self.call(self.client_for(Role.WAITER), "get", "roles").status_code, 403)

    def test_writes_need_the_csrf_token(self):
        client = self.client_for(Role.OWNER, enforce_csrf_checks=True)
        for method, path in [("post", "sign-in"), ("post", "setup"), ("post", "sign-out"), ("put", "restaurant"), ("post", "team")]:
            with self.subTest(path=path):
                self.assertEqual(self.call(client, method, path).status_code, 403)
        token = client.get("/api/session").json()["csrf"]
        response = self.call(client, "post", "sign-out", headers={"X-CSRFToken": token})
        self.assertEqual(response.status_code, 200)

    def test_pages_carry_security_headers(self):
        response = Client().get("/")
        self.assertIn("default-src 'self'", response["Content-Security-Policy"])
        self.assertEqual(response["X-Frame-Options"], "DENY")
        self.assertEqual(response["X-Content-Type-Options"], "nosniff")
