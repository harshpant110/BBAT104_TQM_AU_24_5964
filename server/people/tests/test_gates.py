"""Every API call is refused unless it is explicitly allowed (ALL-007, ALL-008, ALL-009)."""

import re

from django.test import Client

from connections.keys import ByKey
from guests.visitors import Guest
from people.access import SignedIn
from people.models import RoleGrant, Staff
from people.permissions import PERMISSIONS, Role
from restroflow.api import api

from .helpers import ApiTestCase, make_staff

PUBLIC = {
    ("GET", "/session"),
    ("POST", "/setup"),
    ("POST", "/sign-in"),
    ("POST", "/sign-in/pin"),
    ("POST", "/password/forgot"),
    ("POST", "/password/reset"),
}
# What guests use without a staff account. The Guest gate lets everybody in and says whose phone and account it is.
GUEST = """
    GET /site, GET /site/menu, GET /site/screens/{code}, GET /site/kiosk/{code}, POST /site/kiosk/{code}/orders, POST /site/tags/{code}/tap, POST /site/tables/{code}/order, POST /site/quote, GET /site/booking-times, POST /site/bookings, GET /site/bookings/{code},
    POST /site/bookings/{code}/cancel, GET /site/tables/{code}, POST /site/tables/{code}/join, GET /site/orders, POST /site/takeaway,
    GET /site/orders/{int:order_id}, POST /site/orders/{int:order_id}/send, POST /site/orders/{int:order_id}/cancel,
    POST /site/orders/{int:order_id}/call, POST /site/orders/{int:order_id}/ask-bill, POST /site/orders/{int:order_id}/pay-at-register, POST /site/orders/{int:order_id}/pay,
    POST /site/orders/{int:order_id}/rate, GET /site/orders/{int:order_id}/invoice.pdf, GET /site/bills/{token}, GET /site/bills/{token}/bill.pdf, POST /site/bills/{token}/pay,
    GET /site/practice/{key}, POST /site/practice/{key}, POST /site/issues, GET /site/issues, POST /site/account, POST /site/account/sign-in,
    POST /site/account/sign-out, POST /site/account/forgot, POST /site/account/reset, POST /site/no-more/{token}
"""
# What a guest needs their own account for.
CUSTOMER = "GET /site/account, PUT /site/account, POST /site/account/password, POST /site/account/delete"
GUEST, CUSTOMER = ({tuple(call.split()) for call in calls.split(",")} for calls in (GUEST, CUSTOMER))
# The payment providers. Their message is signed, and only makes us ask them back.
PUBLIC.add(("POST", "/pay/message/{provider}"))
# The program on a Windows computer that prints. It shows the secret of its printer.
PUBLIC |= {("POST", "/print-helper/next"), ("POST", "/print-helper/done")}
# Buzzers show their own secret too.
PUBLIC |= {("POST", "/buzzer/ask"), ("POST", "/buzzer/pressed")}
# Delivery apps sign their orders.
PUBLIC.add(("POST", "/orders-from/{code}"))
# AI assistants show a personal key, and are then that person.
PUBLIC.add(("POST", "/mcp"))
# Other software, by the right its key needs.
KEYS = {
    ("GET", "/connect/menu"): "menu", ("GET", "/connect/orders"): "read_orders", ("GET", "/connect/orders/{int:order_id}"): "read_orders",
    ("POST", "/connect/orders"): "make_orders", ("GET", "/connect/booking-times"): "book", ("POST", "/connect/bookings"): "book",
}  # fmt: skip
ANY_STAFF = {
    ("POST", "/sign-out"),
    ("POST", "/session/tab"),
    ("POST", "/me/password"),
    ("PUT", "/me"),
    ("PUT", "/me/theme"),
    ("GET", "/pulse"),
    ("GET", "/workspace"),
    ("GET", "/bookings/month"),
    ("GET", "/alerts"),
    ("GET", "/notes"),
    ("POST", "/notes/read"),
    ("GET", "/me/messages"),
    ("POST", "/offline/set-aside"),
} | {
    ("POST", f"/me/{path}")
    for path in ("pin", "delete", "two-step/start", "two-step", "two-step/off", "messages", "messages/off", "messages/test", "phone/kept")
}
# Every other call, by the permission that opens it. Where several are named, any one is enough.
GUARDED = {
    "manage_team": [
        "GET /team", "POST /team", "PUT /team/{int:member_id}", "DELETE /team/{int:member_id}", "POST /team/{int:member_id}/password",
        "POST /team/{int:member_id}/switch-off", "POST /team/{int:member_id}/switch-on", "PUT /departments",
        "POST /team/{int:member_id}/two-step/reset", "GET /shared-devices", "POST /shared-devices", "POST /shared-devices/{int:device_id}/stop",
        "GET /phones", "POST /phones/{int:phone_id}/{what}",
    ],
    "edit_roles": ["GET /roles", "PUT /roles/{role}", "GET /emergency", "POST /emergency", "POST /emergency/end",
        "GET /team/{int:member_id}/rights", "PUT /team/{int:member_id}/rights"],
    "keep_time": [
        "GET /my-work", "POST /clock/in", "POST /clock/break", "POST /clock/out", "POST /my-times", "POST /my-leave", "POST /my-leave/{int:leave_id}/take-back",
    ],
    "plan_staff": [
        "GET /staff-now", "GET /staff-performance", "GET /leave", "GET /staff-times", "POST /staff-times", "PUT /staff-times/{int:stint_id}", "POST /staff-times/{int:stint_id}/remove",
        "POST /leave/{int:leave_id}/decide", "GET /shifts", "POST /shifts", "PUT /shifts/{int:planned_id}", "POST /shifts/{int:planned_id}/remove",
    ],
    "pay_wages": [
        "GET /wages", "PUT /wages/people/{int:person_id}", "POST /wages/runs", "GET /wages/runs/{int:run_id}", "PUT /wages/runs/{int:run_id}",
        "DELETE /wages/runs/{int:run_id}", "PUT /wages/runs/{int:run_id}/people/{int:person_id}", "POST /wages/runs/{int:run_id}/finish",
        "POST /wages/runs/{int:run_id}/reopen", "POST /wages/runs/{int:run_id}/pay", "GET /wages/runs/{int:run_id}/file.{kind}",
        "GET /wages/runs/{int:run_id}/payslips/{int:person_id}.pdf",
    ],
    "view_audit_log": ["GET /audit"],
    "handle_guest_orders": ["GET /guest-orders", "POST /orders-from/not-taken/{int:row_id}/seen"],
    "manage_stock edit_restaurant": ["GET /stock/rules", "PUT /stock/rules"],
    "handle_guest_orders edit_restaurant": ["POST /guest-orders/pause"],
    "edit_restaurant": ["GET /guest-setup", "PUT /website/identity", "GET /connections", "POST /connections/personal", "POST /connections/personal/{int:key_id}/revoke", "POST /connections/messages/{int:message_id}/again", "POST /connections/addresses/{int:address_id}/test",
        *(f"{call.replace('*', kind)}" for kind, one in (("keys", "key_id"), ("addresses", "address_id"), ("platforms", "platform_id")) for call in (
            "POST /connections/*", f"PUT /connections/*/{{int:{one}}}", f"POST /connections/*/{{int:{one}}}/new", f"DELETE /connections/*/{{int:{one}}}")),
        "GET /kiosk", "PUT /kiosk", "POST /kiosk/new-address", "GET /restaurant", "PUT /restaurant", "GET /backups", "PUT /backups", "POST /backups/now", "POST /backups/link", "GET /backups/file", "POST /backups/restore", "POST /backups/forget", "PUT /backups/outside", "DELETE /backups/outside",
        "GET /guest-rules", "PUT /guest-rules", "GET /gst-certificate", "POST /gst-certificate", "DELETE /gst-certificate", "GET /gst-certificate/file"],
    "edit_website": [
        "GET /website", "PUT /website", "GET /opening", "PUT /opening/week", "POST /opening/days", "DELETE /opening/days/{int:day_id}",
        "POST /opening/closures", "DELETE /opening/closures/{int:closure_id}", "GET /site-photos", "POST /site-photos/add/{place}",
        "PUT /site-photos/{int:photo_id}", "DELETE /site-photos/{int:photo_id}", "POST /site-photos/sort",
    ],
    "work_kitchen manage_orders take_orders": ["POST /buzzers/{int:buzzer_id}/stop"],
    "manage_devices": [
        "GET /buzzers", "POST /buzzers", "PUT /buzzers/{int:buzzer_id}", "DELETE /buzzers/{int:buzzer_id}", "POST /buzzers/{int:buzzer_id}/new-code",
        "POST /buzzers/{int:buzzer_id}/test",
        "GET /customer-screens/setup", "POST /customer-screens", "PUT /customer-screens/{int:screen_id}",
        "POST /customer-screens/{int:screen_id}/new-address", "DELETE /customer-screens/{int:screen_id}", "POST /adverts/picture", "POST /adverts/video",
        "PUT /adverts/{int:advert_id}", "DELETE /adverts/{int:advert_id}", "POST /adverts/sort",
        "GET /printers/setup", "GET /printers/{int:printer_id}/check", "POST /printers", "PUT /printers/{int:printer_id}", "DELETE /printers/{int:printer_id}", "POST /printers/{int:printer_id}/test",
        "POST /printers/{int:printer_id}/new-code", "GET /printers/{int:printer_id}/program",
    ],
    "take_payments manage_devices": ["GET /customer-screens"],
    "take_payments work_kitchen manage_devices": ["POST /printers/{int:printer_id}/next", "POST /print-jobs/{int:job_id}/done", "POST /print-jobs/{int:job_id}/settle"],
    "read_feedback": ["GET /ratings", "GET /issues", "POST /issues/{int:issue_id}/solve"],
    "take_orders take_payments read_feedback": ["POST /issues"],
    "manage_bookings take_orders take_payments watch_service manage_tables": ["GET /bookings"],
    "manage_bookings": [
        "GET /bookings/free-tables", "POST /bookings", "PUT /bookings/{int:booking_id}", "GET /bookings/{int:booking_id}",
        "POST /bookings/{int:booking_id}/status", "POST /bookings/{int:booking_id}/deposit/apply", "GET /bookings/{int:booking_id}/deposit", "PUT /bookings/{int:booking_id}/deposit",
        "POST /bookings/{int:booking_id}/deposit/payments",
    ],
    "handle_guest_orders take_orders manage_orders": [
        "POST /tickets/{int:ticket_id}/answer", 
    ],
    "keep_papers": [
        "GET /equipment", "POST /equipment", "PUT /equipment/{int:machine_id}", "POST /equipment/{int:machine_id}/services",
        "POST /equipment/services/{int:service_id}/remove", "GET /documents", "GET /documents/{int:paper_id}", "POST /documents",
        "PUT /documents/{int:paper_id}", "DELETE /documents/{int:paper_id}", "POST /documents/{int:paper_id}/files",
        "DELETE /documents/files/{int:file_id}", "GET /documents/files/{int:file_id}",
    ],
    "declare_allergens confirm_allergens edit_restaurant": ["GET /allergens", "GET /allergens/{kind}/{int:thing_id}"],
    "declare_allergens": ["POST /allergens/{kind}/{int:thing_id}", "PUT /allergens/list"],
    "confirm_allergens": ["POST /allergens/statements/{int:statement_id}/confirm"],
    "edit_service_settings": ["GET /service-settings", "PUT /service-settings"],
    "manage_menu": [
        "POST /menu/categories", "PUT /menu/categories/{int:category_id}",
        "POST /menu/categories/{int:category_id}/remove", "PUT /menu/order",
        "POST /menu/dishes", "PUT /menu/dishes/{int:dish_id}", "PUT /menu/dishes/{int:dish_id}/price", "POST /menu/dishes/{int:dish_id}/remove",
        "PUT /menu/dishes/{int:dish_id}/photo", "POST /menu/dishes/{int:dish_id}/photo/remove", "POST /menu/prices",
        "POST /menu/courses", "POST /menu/courses/{int:course_id}/use", "POST /menu/courses/{int:course_id}/remove", "PUT /menu/stations",
        "GET /menu/file.{kind}", "POST /menu/file",
    ],
    "take_orders take_payments manage_menu see_sales": ["GET /menu", "GET /menu/edit"],
    "mark_availability": ["GET /dishes", "PUT /dishes/{int:dish_id}/availability"],
    "take_orders watch_service manage_tables": ["GET /tables", "GET /tables/{int:table_id}/card"],
    "manage_tables": [
        "POST /tables", "PUT /tables/{int:table_id}", "POST /tables/{int:table_id}/remove", "POST /tables/assign",
        "POST /tables/{int:table_id}/new-code", "POST /tables/many", "PUT /tables/many", "POST /tables/many/remove", "POST /floors", "PUT /floors", "PUT /tables/{int:table_id}/place", "POST /layouts",
        "POST /layouts/{int:layout_id}/save", "POST /layouts/{int:layout_id}/use", "POST /layouts/{int:layout_id}/remove",
        "GET /table-tags", "PUT /table-tags/rules", "POST /table-tags", "POST /table-tags/{int:tag_id}/keys", "PUT /table-tags/{int:tag_id}", "GET /table-tags/{int:tag_id}/touches", "POST /table-tags/{int:tag_id}/replace", "POST /table-tags/{int:tag_id}/new-keys", "POST /table-tags/check", "DELETE /table-tags/{int:tag_id}",
    ],
    "handle_guest_orders take_orders": [
        "POST /tables/{int:table_id}/guests/open", "GET /tables/{int:table_id}/guests", "POST /tables/{int:table_id}/guests/close",
    ],
    "take_orders manage_tables": ["POST /tables/{int:table_id}/state"],
    "take_orders manage_bookings": [
        "GET /waiting", "POST /waiting", "PUT /waiting/{int:waiting_id}", "POST /waiting/{int:waiting_id}/left",
    ],
    "manage_tables edit_website": ["GET /table-cards"],
    "manage_tables manage_orders watch_service take_orders": ["GET /waiters"],
    "take_orders watch_service manage_orders handle_guest_orders": ["GET /orders", "GET /orders/find", "GET /orders/history", "GET /orders/{int:order_id}", "GET /orders/{int:order_id}/sums"],
    "take_orders": ["POST /orders", "POST /orders/{int:order_id}/ask-to-cancel", "GET /reports/mine",
        "POST /quick-orders", "POST /quick-orders/sum", "POST /waiting/{int:waiting_id}/seat",
        "POST /orders/{int:order_id}/ask-to-hand-over", "POST /orders/{int:order_id}/beside"],
    "take_orders watch_service manage_orders handle_guest_orders take_payments": ["GET /orders/{int:order_id}/so-far.pdf"],
    "take_payments take_orders": ["POST /orders/{int:order_id}/print-so-far", "PUT /customer-screens/{int:screen_id}/show", "POST /customer-screens/here", "GET /billing"],
    "take_payments see_sales take_orders": ["GET /bills/{int:bill_id}/invoice.pdf"],
    "take_orders watch_service work_kitchen": ["GET /kitchen/now"],
    "take_payments work_kitchen manage_devices take_orders": ["GET /printers"],
    "take_orders manage_orders handle_guest_orders take_payments": [
        "POST /orders/{int:order_id}/split", "POST /orders/{int:order_id}/move-dishes", "POST /orders/{int:order_id}/join",
    ],
    "work_kitchen take_orders manage_orders handle_guest_orders": ["POST /tickets/{int:ticket_id}/talk", "POST /talks/{int:talk_id}/answer"],
    "take_orders manage_orders handle_guest_orders": [
        "POST /orders/{int:order_id}/called", "POST /orders/{int:order_id}/send", "POST /orders/{int:order_id}/serve", "POST /orders/{int:order_id}/ask-bill",
        "POST /orders/{int:order_id}/cancel", "POST /tickets/{int:ticket_id}/release", "POST /tickets/{int:ticket_id}/plan",
        "PUT /orders/{int:order_id}/allergies", "PUT /orders/{int:order_id}/details", "POST /orders/{int:order_id}/table",
    ],
    "manage_orders": [
        "POST /orders/{int:order_id}/cancel-dishes", "POST /orders/{int:order_id}/waiter"
    ],
    "watch_service": ["GET /today"],
    "work_kitchen": ["GET /kitchen/home", "GET /kitchen", "POST /kitchen/tickets/{int:ticket_id}/move", "POST /kitchen/lines/{int:line_id}/move", "POST /kitchen/tickets/{int:ticket_id}/answer", "POST /kitchen/tickets/{int:ticket_id}/mark", "POST /kitchen/tickets/{int:ticket_id}/served"],
    "work_kitchen manage_orders": ["POST /kitchen/tickets/{int:ticket_id}/call", "GET /kitchen/report", "GET /kitchen/prep-list", "POST /kitchen/tickets/{int:ticket_id}/refuse", "GET /kitchen/tickets/{int:ticket_id}/guest", "GET /kitchen/tickets/{int:ticket_id}"],
    "work_kitchen manage_orders take_orders take_payments": ["GET /kitchen/tickets/{int:ticket_id}/slip.pdf", "POST /kitchen/tickets/{int:ticket_id}/print"],
    "take_payments": [
        "POST /offline/sales", "POST /offline/orders/{int:order_id}/collect",
        "POST /orders/{int:order_id}/bill", "POST /bills/{int:bill_id}/take-over", "PUT /bills/{int:bill_id}",
        "POST /bills/{int:bill_id}/issue", "POST /bills/{int:bill_id}/payments", "GET /bills/{int:bill_id}/upi-code", "POST /bills/{int:bill_id}/print", "POST /bills/{int:bill_id}/paid-here", "POST /printers/{int:printer_id}/drawer",
        "GET /till", "GET /till/today", "POST /till/open", "POST /till/cash", "POST /till/count",
        "GET /bills/{int:bill_id}/guest-link", "POST /online-payments/{int:page_id}/ask", "POST /bills/{int:bill_id}/pay-later", "POST /bills/{int:bill_id}/voucher",
        "GET /orders/{int:order_id}/checkout", "POST /orders/{int:order_id}/checkout", "POST /orders/{int:order_id}/checkout/look", "GET /orders/{int:order_id}/upi-code", "GET /orders/{int:order_id}/online", "POST /orders/{int:order_id}/online",
    ],
    "take_payments cancel_bills": ["POST /bills/{int:bill_id}/cancel"],
    "take_payments see_sales": [
        "GET /orders/{int:order_id}/bill",
        "GET /bills", "GET /bills/{int:bill_id}", "GET /refunds/{int:refund_id}/credit-note.pdf",
        "GET /online-payments", "GET /owed",
    ],
    "give_discounts": ["POST /bills/{int:bill_id}/discounts"],
    "give_discounts take_payments": ["POST /bills/{int:bill_id}/discounts/{int:discount_id}/remove"],
    "see_customers": [
        "GET /customers", "GET /customers/find", "GET /customers/rules", "POST /customers", "GET /customers/{int:customer_id}", "PUT /customers/{int:customer_id}",
        "PUT /customers/{int:customer_id}/addresses", "POST /customers/{int:customer_id}/join", "POST /customers/{int:customer_id}/delete",
        "POST /customers/{int:customer_id}/friend", "PUT /orders/{int:order_id}/customer", "GET /gift-cards", "POST /gift-cards", "GET /gift-cards/{int:card_id}/slip.pdf",
    ],
    "see_customers take_payments": ["POST /gift-cards/look"],
    "manage_offers": [
        "POST /customers/{int:customer_id}/points",
        "GET /vouchers", "POST /vouchers", "PUT /vouchers/{int:voucher_id}", "DELETE /vouchers/{int:voucher_id}", "GET /happy-hours", "POST /happy-hours", "PUT /happy-hours/{int:hour_id}", "DELETE /happy-hours/{int:hour_id}",
        "PUT /gift-cards/{int:card_id}", "GET /campaigns", "POST /campaigns", "DELETE /campaigns/{int:campaign_id}", "POST /campaigns/{int:campaign_id}/send", "GET /campaigns/{int:campaign_id}/audience.csv",
    ],
    "give_refunds": ["POST /bookings/{int:booking_id}/deposit/refunds", "POST /bills/{int:bill_id}/refunds"],
    "give_refunds edit_money_rules": ["POST /online-payments/{int:page_id}/solve", "POST /online-refunds/{int:refund_id}/solve"],
    "take_orders take_payments approve_requests": [
        "GET /approvals/mine", "GET /approvers", "POST /approvals/{int:approval_id}/withdraw",
    ],
    "approve_requests": [
        "GET /approvals", "POST /approvals/{int:approval_id}/decide", "POST /tills/counts/{int:count_id}/decide",
        "GET /refund-limit", "POST /refund-limit/ask", "POST /expenses/{int:expense_id}/void",
    ],
    "approve_requests see_sales": ["GET /tills"],
    "take_payments approve_requests see_sales": ["GET /tills/{int:shift_id}/report.pdf", "GET /tills/{int:shift_id}/settlement.{kind}"],
    "take_payments give_refunds record_expenses work_kitchen": ["GET /offline/pack"],
    "record_expenses": ["POST /offline/expenses", "POST /expenses", "GET /petty-cash", "POST /petty-cash/put-in", "POST /petty-cash/count"],
    "record_expenses approve_requests see_sales": ["GET /expenses"],
    "see_profit": [
        "GET /budgets", "PUT /budgets", "DELETE /budgets/{int:budget_id}", "GET /gst", "GET /branches", "GET /profit", "GET /balance", "GET /journal.{kind}", "GET /bank", "POST /bank/file",
        "POST /bank/match", "GET /bank/{int:line_id}/costs", "POST /bank/{int:line_id}/match", "POST /bank/{int:line_id}/set-aside",
    ],
    "close_day": ["GET /cash-close", "POST /cash-close/{day}"],
    "see_sales": ["GET /home", "PUT /home", "GET /reports/refunds-today", "GET /workspace/trends", "GET /reports", "GET /reports/view/{code}", "GET /reports/summary/{section}", "GET /reports/orders/{int:order_id}"],
    "export_reports": ["GET /audit/file.{kind}",
        "GET /reports/files/{code}.{kind}", "GET /report-mails", "POST /report-mails", "PUT /report-mails/{int:mail_id}", "DELETE /report-mails/{int:mail_id}",
        "POST /report-mails/{int:mail_id}/send",
    ],
    "see_stock": [
        "GET /stock/items", "GET /stock/items/{int:item_id}", "GET /stock/moves", "GET /stock/expiring", "GET /stock/recipes",
        "GET /stock/recipes/{kind}/{int:thing_id}", "GET /stock/entries", "GET /stock/entries/{int:entry_id}",
        "GET /stock/report", "GET /stock/made/days", "GET /stock/made/report", "GET /stock/waste",
    ],
    "record_stock": [
        "POST /stock/entries", "PUT /stock/entries/{int:entry_id}", "POST /stock/entries/{int:entry_id}/post", "POST /stock/entries/{int:entry_id}/drop",
        "POST /stock/entries/{int:entry_id}/quality", "PUT /stock/entries/{int:entry_id}/photo", "GET /stock/wanted", "POST /stock/wanted", "GET /stock/recipes/made",
    ],
    "manage_stock": [
        "POST /stock/items", "PUT /stock/items/{int:item_id}", "PUT /stock/places",
        "GET /stock/files/{what}.{kind}", "GET /stock/entries/file.{kind_of_file}", "POST /stock/recipes/kept/{int:kept_id}/use", "POST /stock/recipes/kept/{int:kept_id}/retire", "POST /stock/file", "PUT /stock/recipes/{kind}/{int:thing_id}",
        "POST /stock/recipes/not-tracked", "POST /stock/entries/{int:entry_id}/undo", "POST /stock/entries/{int:entry_id}/look",
        "GET /suppliers", "POST /suppliers", "PUT /suppliers/{int:supplier_id}", "POST /stock/wanted/{int:wanted_id}/decide",
        "GET /stock/offers", "POST /stock/offers", "POST /stock/offers/{int:offer_id}/accept", "POST /stock/offers/{int:offer_id}/close",
        "GET /stock/purchases", "GET /stock/purchases/{int:purchase_id}", "POST /stock/purchases", "PUT /stock/purchases/{int:purchase_id}",
        "POST /stock/purchases/{int:purchase_id}/move", "GET /stock/deliveries", "GET /stock/deliveries/{int:delivery_id}", "POST /stock/deliveries",
        "POST /stock/deliveries/{int:delivery_id}/send-back", "GET /stock/invoices", "GET /stock/invoices/{int:invoice_id}", "POST /stock/invoices",
        "POST /stock/invoices/read", "POST /stock/invoices/{int:invoice_id}/pay", "POST /stock/invoices/{int:invoice_id}/cancel",
        "POST /stock/invoice-payments/{int:payment_id}/take-back", "GET /stock/price-check", "GET /stock/returns", "GET /stock/shopping-list", "GET /stock/made/yields", "GET /stock/made/{what}.csv",
    ],
    "manage_stock see_sales": ["GET /stock/food-cost"],
    "give_refunds manage_stock": ["GET /stock/sold/{int:order_id}", "POST /stock/came-back"],
    "edit_money_rules": ["GET /money-rules", "PUT /money-rules", "PUT /money-rules/people/{int:staff_id}", "GET /payment-provider", "PUT /payment-provider",
        "PUT /payment-provider/keys", "POST /payment-provider/{provider}/{side}/check", "DELETE /payment-provider/{provider}/{side}", "PUT /payment-provider/others", "GET /watch-rules", "PUT /watch-rules", "POST /unusual/seen", "GET /points-rules", "PUT /points-rules"],
}  # fmt: skip
GUARDED = {tuple(call.split(" ")): tuple(who.split(" ")) for who, calls in GUARDED.items() for call in calls}

# Who starts with what. Read this table before you change it: it is the whole security policy on one page.
STARTING = {
    Role.OWNER: "manage_team edit_roles edit_restaurant view_audit_log watch_service approve_requests see_sales edit_money_rules "
    "edit_website read_feedback see_stock see_profit export_reports plan_staff pay_wages manage_devices edit_service_settings record_expenses close_day",
    Role.MANAGER: "manage_team watch_service take_orders manage_orders manage_tables manage_menu mark_availability "
    "edit_service_settings give_discounts give_refunds cancel_bills approve_requests close_day see_sales "
    "handle_guest_orders manage_bookings declare_allergens edit_website read_feedback see_stock record_stock manage_stock record_expenses keep_time plan_staff "
    "see_customers manage_offers manage_devices confirm_allergens keep_papers take_payments work_kitchen",
    Role.CASHIER: "watch_service take_orders take_payments give_discounts give_refunds handle_guest_orders record_expenses keep_time see_customers",
    Role.WAITER: "take_orders keep_time",
    Role.CHEF: "work_kitchen mark_availability declare_allergens see_stock record_stock keep_time",
    Role.KITCHEN: "work_kitchen mark_availability see_stock record_stock keep_time",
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
        self.assertEqual(set(found), PUBLIC | GUEST | CUSTOMER | ANY_STAFF | set(KEYS) | set(GUARDED))
        for key, gate in found.items():
            if key in PUBLIC:
                self.assertIsNone(gate, key)
            elif key in KEYS:
                self.assertIsInstance(gate, ByKey, key)
                self.assertEqual(gate.right, KEYS[key], key)
            elif key in GUEST | CUSTOMER:
                self.assertIsInstance(gate, Guest, key)
                self.assertEqual(gate.signed_in, key in CUSTOMER, key)
            else:
                self.assertIsInstance(gate, SignedIn, key)
                self.assertEqual(set(gate.any_of), set(GUARDED.get(key, ())), key)

    def paths(self):
        spare = Staff.objects.filter(username="spare").first() or make_staff(Role.CHEF, "spare")
        for (method, path), any_of in GUARDED.items():
            path = (
                path.replace("{int:member_id}", str(spare.id))
                .replace("{role}", "waiter")
                .replace("{day}", "2026-01-05")
                .replace("{place}", "food")
                .replace("{kind}", "csv")
                .replace("{what}", "report")
            )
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

    def test_a_customer_account_opens_no_staff_call_and_the_other_way_round(self):
        body = {"name": "Asha", "phone": "9876543210", "password": "Tamarind-river-41", "agree": True}
        customer = Client()
        self.assertEqual(self.call(customer, "post", "site/account", body).status_code, 200)
        for method, path, _ in self.paths():
            self.assertEqual(self.call(customer, method, path).status_code, 401, path)
        for role in Role:
            for method, path in CUSTOMER:
                self.assertEqual(self.call(self.client_for(role), method.lower(), path.lstrip("/")).json()["code"], "customer_signed_out")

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
        for method, path in [("post", "sign-in"), ("post", "setup"), ("post", "sign-out"), ("put", "restaurant"), ("post", "team"), ("post", "site/account"),
            ("post", "site/bookings"), ("post", "site/takeaway")]:  # fmt: skip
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
