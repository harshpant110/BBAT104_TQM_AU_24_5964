"""Bills, payments, discounts, refunds and approvals."""

import uuid
from datetime import date, timedelta
from unittest.mock import patch
from urllib.parse import urlencode

from django.db import DatabaseError, connection, transaction

from books.journal import entries
from money.models import Approval, Bill, BillLine, Discount, Payment, Refund
from money.pdf import credited_taxes
from money.reports import figures
from people.models import AuditEntry, RoleGrant, Staff
from people.permissions import Role
from people.tests.helpers import make_staff
from restaurant.models import Counter, Restaurant
from service.models import Order, Table

from .base import MoneyTestCase


class BillTests(MoneyTestCase):
    def test_a_gst_bill_from_order_to_paid(self):
        bill = self.draft((self.dal, 2), (self.roti, 3))
        self.assertEqual(bill["figures"]["total"], 51500)  # 490 + 24.50 GST = 514.50, rounded
        bill = self.issue(bill)
        self.assertRegex(bill["number"], r"^RF-\d\d-\d\d/00001$")
        self.assertEqual(bill["taxes"], [{"rate": "5.00", "taxable": 49000, "cgst": 1225, "sgst": 1225, "igst": 0}])
        self.assertEqual((bill["figures"]["rounding"], bill["due"]), (50, 51500))
        bill = self.pay(bill, 20000)
        self.assertEqual((bill["received"], bill["due"], bill["order"]["status"]), (20000, 31500, "open"))
        bill = self.pay(bill, method="card")
        self.assertEqual((bill["due"], bill["order"]["is_paid"], bill["order"]["status"]), (0, True, "open"))  # still cooking
        self.kitchen("ready")
        self.ok(self.waiter, "post", f"orders/{bill['order']['id']}/serve")
        self.assertEqual(self.ok(self.cashier, "get", f"bills/{bill['id']}")["order"]["status"], "closed")
        self.open(table=self.t3)  # the table is free again

    def test_an_unregistered_restaurant_shows_no_gst(self):
        Restaurant.objects.update(gst_status="none")
        bill = self.issue(self.draft())
        self.assertEqual((bill["taxes"], bill["figures"]["total"]), ([], 20000))
        self.assertNotIn("GST", str(Bill.objects.get().seller["gstin"]))

    def test_rates_come_from_dish_then_category_then_restaurant(self):
        self.dal.gst_rate, self.dal.category.gst_rate = 18, 12
        self.dal.save()
        self.dal.category.save()
        bill = self.issue(self.draft((self.dal, 1), (self.roti, 1)))
        self.assertEqual([(t["rate"], t["taxable"]) for t in bill["taxes"]], [("12.00", 3000), ("18.00", 20000)])
        Restaurant.objects.update(gst_rate=28)
        self.dal.gst_rate = 0
        self.dal.save()
        self.assertEqual([t["rate"] for t in self.ok(self.cashier, "get", f"bills/{bill['id']}")["taxes"]], ["12.00", "18.00"])  # ALL-011

    def test_the_total_the_cashier_saw_is_the_total_that_is_billed(self):
        bill = self.draft()
        order = bill["order"]
        self.send(order, (self.roti, 1))
        self.no("total_changed", self.cashier, "post", f"bills/{bill['id']}/issue", {"total": bill["figures"]["total"]})
        self.issue(self.ok(self.cashier, "get", f"bills/{bill['id']}"))
        body = {"key": str(uuid.uuid4()), "items": self.items((self.dal, 1))}
        self.no("already_billed", self.waiter, "post", f"orders/{order['id']}/send", body)
        self.no("already_billed", self.manager, "post", f"orders/{order['id']}/cancel", {"reason": "Because"})

    def test_only_one_cashier_has_a_bill(self):
        make_staff(Role.CASHIER, "cashier2")
        other = self.client_for("cashier2")
        bill = self.draft()
        seen = self.ok(other, "post", f"orders/{bill['order']['id']}/bill")
        self.assertEqual((seen["id"], seen["is_mine"]), (bill["id"], False))
        self.no("taken", other, "post", f"bills/{bill['id']}/issue", {"total": 21000})
        self.ok(other, "post", f"bills/{bill['id']}/take-over")
        self.no("taken", self.cashier, "post", f"bills/{bill['id']}/issue", {"total": 21000})
        self.issue(bill, client=other)
        self.assertTrue(AuditEntry.objects.filter(action="bill_taken_over").exists())

    def test_payments(self):
        bill = self.issue(self.draft())
        path = f"bills/{bill['id']}/payments"
        body = {"key": str(uuid.uuid4()), "method": "upi", "amount": 10000}
        for _ in range(3):  # double tap, retry
            self.assertEqual(self.ok(self.cashier, "post", path, body)["received"], 10000)
        self.assertEqual(Payment.objects.count(), 1)
        self.no("try_again", self.cashier, "post", path, {**body, "amount": 5000})
        self.no("too_much", self.cashier, "post", path, {**body, "key": str(uuid.uuid4()), "amount": 11001})
        self.no("no_till", self.cashier, "post", path, {**body, "key": str(uuid.uuid4()), "method": "cash"})
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 50000})
        cash = {"key": str(uuid.uuid4()), "method": "cash", "amount": 11000, "tip": 500}
        self.no("too_little_cash", self.cashier, "post", path, {**cash, "tendered": 11000})
        bill = self.ok(self.cashier, "post", path, {**cash, "tendered": 20000})
        self.assertEqual((bill["due"], bill["payments"][-1]["tip"]), (0, 500))
        self.no("too_much", self.cashier, "post", path, {**body, "key": str(uuid.uuid4()), "amount": 1})
        for amount in (0, -100, 1.5, "100"):
            self.no("check_fields", self.cashier, "post", path, {**body, "key": str(uuid.uuid4()), "amount": amount})

    def test_the_owner_can_allow_cash_without_a_till(self):
        rules = self.ok(self.owner, "get", "money-rules")["rules"]
        self.ok(self.owner, "put", "money-rules", {**rules, "cash_needs_till": False})
        self.paid(method="cash")

    def test_the_service_charge_is_added_unless_the_guests_say_no(self):
        self.ok(self.manager, "put", "service-settings", {"service_charge_percent": 10, "round_to_rupee": True, "kitchen_target_minutes": 20})
        bill = self.draft()
        self.assertEqual((bill["figures"]["service_charge"], bill["figures"]["total"]), (2000, 23000))
        bill = self.ok(self.cashier, "put", f"bills/{bill['id']}", {"with_service_charge": False})
        self.assertEqual((bill["figures"]["service_charge"], bill["figures"]["total"]), (0, 21000))

    def test_customer_details_are_hidden_from_the_owner(self):
        bill = self.draft()
        fields = {"customer_name": "Nila Bose", "customer_phone": "98765 43210", "customer_gstin": "27AAPFU0939F1ZV"}
        self.ok(self.cashier, "put", f"bills/{bill['id']}", fields)
        self.no("check_fields", self.cashier, "put", f"bills/{bill['id']}", {"customer_gstin": "WRONG"})
        bill = self.issue(bill)
        self.assertEqual(bill["customer_name"], "Nila Bose")
        self.assertNotIn("Nila", str(self.ok(self.owner, "get", f"bills/{bill['id']}")))
        self.assertEqual(self.ok(self.owner, "get", "bills", {"text": "Nila"})["bills"], [])
        self.assertEqual(len(self.ok(self.cashier, "get", "bills", {"text": "nila"})["bills"]), 1)
        for client in (self.cashier, self.owner):
            pdf = client.get(f"/api/bills/{bill['id']}/invoice.pdf?download=true")
            self.assertTrue(pdf.content.startswith(b"%PDF"))
            self.assertIn("attachment", pdf["Content-Disposition"])

    def test_cancelling_a_bill(self):
        bill = self.issue(self.draft())
        asked = self.ok(self.cashier, "post", f"bills/{bill['id']}/cancel", {"reason": "Wrong table"})["asked"]
        self.assertEqual(asked["status"], "waiting")
        self.ok(self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        bill = self.ok(self.cashier, "get", f"bills/{bill['id']}")
        self.assertEqual((bill["status"], bill["cancel_reason"], bill["order"]["is_billed"]), ("cancelled", "Wrong table", False))
        again = self.issue(self.ok(self.cashier, "post", f"orders/{bill['order']['id']}/bill"))
        self.assertTrue(again["number"].endswith("00002"))  # the first number stays used
        self.pay(again, 100)
        self.no("has_payments", self.manager_with("take_payments"), "post", f"bills/{again['id']}/cancel", {"reason": "Mistake"})

    def manager_with(self, permission):
        RoleGrant.objects.get_or_create(role="manager", permission=permission)
        return self.manager

    def test_invoice_numbers_have_no_gaps_and_restart_each_financial_year(self):
        bill = self.draft()
        self.no("total_changed", self.cashier, "post", f"bills/{bill['id']}/issue", {"total": 1})
        with patch("money.bills.record", side_effect=RuntimeError):  # fails after the number was taken
            with self.assertRaises(RuntimeError):
                self.issue(bill)
        self.assertFalse(Counter.objects.filter(name__startswith="invoice").exists())
        with patch("money.bills.timezone.localdate", return_value=date(2027, 3, 31)):
            self.assertEqual(self.issue(bill)["number"], "RF-26-27/00001")
        with patch("money.bills.timezone.localdate", return_value=date(2027, 4, 1)):
            self.assertEqual(self.issue(self.draft(table=self.t1))["number"], "RF-27-28/00001")

    def test_the_database_keeps_issued_bills_and_money_as_they_are(self):
        self.ok(self.cashier, "post", f"bills/{(bill := self.draft())['id']}/discounts", {"percent": 5, "reason": "Regular"})
        self.pay(self.issue(self.ok(self.cashier, "get", f"bills/{bill['id']}")))
        Restaurant.objects.update(refund_limit=100000)
        self.ok(self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(100))
        for change in [
            lambda: Bill.objects.update(total=1),
            lambda: Bill.objects.update(status="draft"),
            lambda: Bill.objects.update(number="X"),
            lambda: BillLine.objects.update(amount=1),
            lambda: BillLine.objects.create(bill_id=bill["id"], name="x", quantity=1, unit_price=1, amount=1, discount=0, taxable=1, gst_rate=0),
            lambda: Discount.objects.update(removed_at="2026-01-01T00:00Z"),
            lambda: Payment.objects.update(amount=1),
            lambda: Payment.objects.update(method="cash"),
            lambda: Refund.objects.update(amount=1),
            lambda: self.sql("DELETE FROM money_payment"),
            lambda: self.sql("DELETE FROM money_refund"),
            lambda: self.sql("DELETE FROM money_bill"),
        ]:
            with self.assertRaises(DatabaseError), transaction.atomic():
                change()

    def sql(self, statement):
        with connection.cursor() as cursor:
            cursor.execute(statement)

    def test_waiters_and_the_kitchen_reach_no_money(self):
        bill = self.issue(self.draft())
        for client in (self.waiter, self.chef):
            for path in ("bills", f"bills/{bill['id']}", "till", "tills", "reports/view/days", "cash-close", "approvals", "money-rules"):
                self.no("not_allowed", client, "get", path)
        self.no("not_allowed", self.chef, "get", "billing")
        # A waiter sees where the bills of their own orders stand, and prints them.
        self.assertEqual([row["bill"]["due"] for row in self.ok(self.waiter, "get", "billing")["orders"]], [bill["due"]])
        self.assertEqual(self.waiter.get(f"/api/bills/{bill['id']}/invoice.pdf").status_code, 200)
        other = self.client_for("waiter2")
        self.assertEqual(self.ok(other, "get", "billing")["orders"], [])
        self.no("not_found", other, "get", f"bills/{bill['id']}/invoice.pdf")
        mine = self.ok(self.waiter, "get", "reports/mine")
        self.assertEqual(mine, {"orders": 1, "open": 1, "sales": 20000, "dine_in": 1, "takeaway": 0, "settled": 0, "bill_asked": 0, "served": 0, "guests": 0})

    def test_the_history_of_orders(self):
        Table.objects.update(waiter=None)
        paid, void, part = self.paid(table=self.t1), self.issue(self.draft(table=self.t2)), self.issue(self.draft(table=self.t3))
        self.pay(part, amount=5000)
        self.ok(self.manager, "post", f"bills/{void['id']}/cancel", {"reason": "Wrong table"})
        self.ok(self.manager, "post", f"orders/{void['order']['id']}/cancel", {"reason": "Guests left", "confirmed": True})
        read = lambda **filters: {row["id"]: row for row in self.ok(self.manager, "get", "orders/history?" + urlencode(filters))["orders"]}
        rows = read()
        self.assertEqual(set(rows), {paid["order"]["id"], void["order"]["id"]})
        self.assertEqual((rows[paid["order"]["id"]]["bill"]["total"], rows[paid["order"]["id"]]["bill"]["is_void"]), (paid["figures"]["total"], False))
        self.assertTrue(rows[void["order"]["id"]]["bill"]["is_void"])
        self.assertEqual(set(read(text=paid["order"]["number"])), {paid["order"]["id"]})
        self.assertEqual(read(of="online"), {})
        Order.objects.filter(pk=paid["order"]["id"]).update(day=date.fromisoformat(self.day()) - timedelta(days=7))
        self.assertEqual(set(read()), {void["order"]["id"]})
        self.assertIn(paid["order"]["id"], read(since=date.fromisoformat(self.day()) - timedelta(days=8)))
        self.assertEqual(self.ok(self.client_for("waiter2"), "get", "orders/history")["orders"], [])

    def test_finding_bills_again(self):
        Table.objects.update(waiter=None)
        plain, refunded, reduced = self.paid(table=self.t1), self.paid(table=self.t2), self.draft()
        self.ok(self.cashier, "put", f"bills/{reduced['id']}", {"customer_name": "Nila Bose", "customer_phone": "9876543210"})
        reduced = self.ok(self.cashier, "post", f"bills/{reduced['id']}/discounts", {"percent": 10, "reason": "Regular guest"})["bill"]
        self.pay(self.issue(reduced), amount=5000)
        self.ok(self.manager, "post", f"bills/{refunded['id']}/refunds", self.refund_body(2100))

        def found(client=self.cashier, **filters):
            return [bill["id"] for bill in self.ok(client, "get", "bills?" + urlencode(filters))["bills"]]

        everything = [refunded["id"], reduced["id"], plain["id"]]
        self.assertCountEqual(found(), everything)
        self.assertEqual(found(status="discounted"), [reduced["id"]])
        self.assertEqual(found(status="part_paid"), [reduced["id"]])
        self.assertEqual(found(status="refunded"), [refunded["id"]])
        self.assertCountEqual(found(status="paid"), [refunded["id"], plain["id"]])
        self.assertEqual(found(status="cancelled"), [])
        self.assertEqual(found(text=f"#{plain['order']['number']}"), [plain["id"]])
        self.assertEqual(found(until=date.fromisoformat(self.day()) - timedelta(days=1)), [])
        self.assertEqual((found(text="nila"), found(text="98765")), ([reduced["id"]], [reduced["id"]]))
        self.assertEqual((found(self.owner, text="nila"), found(self.owner, text="98765")), ([], []))  # guests stay private

    def test_only_an_open_order_with_dishes_can_be_billed(self):
        order = self.open(table=self.t3)
        for path in ("bill", "ask-bill"):
            self.no("nothing_ordered", self.cashier if path == "bill" else self.waiter, "post", f"orders/{order['id']}/{path}")
        order = self.send(order, (self.dal, 1))
        self.ok(self.waiter, "post", f"orders/{order['id']}/ask-bill")
        self.assertEqual([a["kind"] for a in self.ok(self.cashier, "get", "alerts")["alerts"]], ["bill"])
        self.assertTrue(self.ok(self.cashier, "get", "billing")["orders"][0]["bill_asked_at"])
        bill = self.ok(self.cashier, "post", f"orders/{order['id']}/bill")
        self.assertEqual(self.ok(self.cashier, "get", "billing")["orders"][0]["bill"]["status"], "draft")
        self.ok(self.manager, "post", f"orders/{order['id']}/cancel", {"reason": "Guests left"})
        self.no("order_finished", self.cashier, "post", f"orders/{order['id']}/bill")
        self.assertGreaterEqual(self.call(self.cashier, "post", f"bills/{bill['id']}/issue", {"total": 21000}).status_code, 400)
        self.assertFalse(Bill.objects.filter(status="issued").exists())

    def test_a_manager_cancels_a_bill_directly(self):
        bill = self.issue(self.draft())
        refused = self.no("check_fields", self.manager, "post", f"bills/{bill['id']}/cancel", {"reason": ""})
        self.assertEqual(refused["fields"], {"reason": "Write at least 3 characters."})
        self.assertIsNone(self.ok(self.manager, "post", f"bills/{bill['id']}/cancel", {"reason": "Wrong table"})["asked"])
        entry = AuditEntry.objects.filter(action="bill_cancelled").get()
        self.assertEqual((entry.actor.role, entry.reason), ("manager", "Wrong table"))
        self.no("wrong_state", self.manager, "post", f"bills/{bill['id']}/cancel", {"reason": "Wrong table"})
        self.no("wrong_state", self.cashier, "post", f"bills/{bill['id']}/issue", {"total": 21000})


class DiscountTests(MoneyTestCase):
    def discount(self, bill, client=None, **body):
        return self.ok(client or self.cashier, "post", f"bills/{bill['id']}/discounts", {"reason": "Regular guest", **body})

    def test_within_the_limit_it_applies_at_once(self):
        bill = self.draft()
        done = self.discount(bill, percent=10)
        self.assertEqual((done["asked"], done["bill"]["figures"]["discount"], done["bill"]["figures"]["total"]), (None, 2000, 18900))
        self.no("same_discount", self.cashier, "post", f"bills/{bill['id']}/discounts", {"percent": 10, "reason": "Regular guest"})
        # A second one, small on its own, is above the limit together with the first
        asked = self.discount(bill, amount=100)["asked"]
        self.assertEqual(asked["status"], "waiting")
        self.no("request_waiting", self.cashier, "post", f"bills/{bill['id']}/issue", {"total": 18900})
        self.ok(self.cashier, "post", f"approvals/{asked['id']}/withdraw")
        self.assertEqual(self.issue(done["bill"])["discounts"][0]["amount"], 2000)

    def test_the_rupee_limit_also_counts(self):
        Staff.objects.filter(role="cashier").update(discount_amount_limit=1500)
        bill = self.draft()
        self.assertIsNone(self.discount(bill, amount=1500)["asked"])
        self.assertIsNotNone(self.discount(bill, amount=1)["asked"])

    def test_the_lower_limit_counts(self):
        """The restaurant's for everybody, somebody's own only when it is lower."""
        for restaurant, own, percent, asks in [(20, None, 20, False), (20, None, 21, True), (10, 50, 10, False), (10, 50, 11, True), (20, 0, 1, True)]:
            with self.subTest(restaurant=restaurant, own=own, percent=percent), transaction.atomic():
                Restaurant.objects.update(most_discount_percent=restaurant)
                Staff.objects.filter(role="cashier").update(discount_percent_limit=own)
                self.assertEqual(self.discount(self.draft(), percent=percent)["asked"] is not None, asks)
                transaction.set_rollback(True)

    def test_approval_in_the_queue(self):
        bill = self.draft((self.dal, 1), (self.roti, 1))
        asked = self.discount(bill, line_id=bill["lines"][0]["id"], percent=50)["asked"]
        self.assertEqual(asked["amount"], 10000)
        self.discount(bill, line_id=bill["lines"][0]["id"], percent=50)  # double tap
        self.assertEqual(Approval.objects.count(), 1)
        self.no("no_reason", self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": False})
        self.ok(self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        self.no("already_decided", self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        bill = self.ok(self.cashier, "get", f"bills/{bill['id']}")
        self.assertEqual((bill["figures"]["discount"], bill["discounts"][0]["approved_by"]), (10000, "Manager Person"))
        self.assertEqual(self.ok(self.cashier, "get", "alerts")["alerts"][0]["kind"], "decided")
        self.issue(bill)

    def test_nobody_approves_their_own_request(self):
        bill = self.draft()
        self.ok(self.manager, "post", f"bills/{bill['id']}/take-over")
        self.assertIsNone(self.discount(bill, client=self.manager, percent=50)["asked"])  # who approves discounts needs nobody
        Restaurant.objects.update(owner_approves_discount_percent=50)
        asked = self.discount(bill, client=self.manager, percent=5)["asked"]
        self.no("own_request", self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        pin = self.pin(self.manager)
        me = self.staff[Role.MANAGER].id
        self.no("own_request", self.manager, "post", f"bills/{bill['id']}/discounts",
                {"percent": 5, "reason": "Regular guest", "approver_id": me, "pin": pin})  # fmt: skip
        self.ok(self.owner, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        with self.assertRaises(DatabaseError), transaction.atomic():
            Approval.objects.update(decided_by=self.staff[Role.MANAGER])

    def test_a_manager_approves_with_a_pin_on_the_spot(self):
        bill, manager = self.draft(), self.staff[Role.MANAGER].id
        self.no("weak_pin", self.manager, "post", "me/pin", {"password": "Tamarind-river-41", "pin": "1234"})
        self.no("wrong_password", self.manager, "post", "me/pin", {"password": "nope", "pin": "4826"})
        pin = self.pin(self.manager)
        self.assertEqual([a["id"] for a in self.ok(self.cashier, "get", "approvers")["approvers"] if a["has_pin"]], [manager])
        done = self.discount(bill, percent=40, approver_id=manager, pin=pin)
        self.assertEqual((done["asked"]["status"], done["bill"]["figures"]["discount"]), ("approved", 8000))
        self.assertEqual(AuditEntry.objects.get(action="approval_given").actor_id, manager)

    def test_guessing_a_pin_is_stopped(self):
        bill, manager = self.draft(), self.staff[Role.MANAGER].id
        pin = self.pin(self.manager)
        body = {"percent": 40, "reason": "Regular guest", "approver_id": manager}
        for _ in range(5):
            self.no("wrong_pin", self.cashier, "post", f"bills/{bill['id']}/discounts", {**body, "pin": "0000"})
        self.no("too_many_tries", self.cashier, "post", f"bills/{bill['id']}/discounts", {**body, "pin": pin})
        self.assertFalse(Discount.objects.exists())

    def test_above_the_owners_threshold_only_the_owner_decides(self):
        rules = self.ok(self.owner, "get", "money-rules")["rules"]
        self.ok(self.owner, "put", "money-rules", {**rules, "owner_approves_discount_percent": 25})
        bill, pin = self.draft(), self.pin(self.manager)
        asked = self.discount(bill, percent=30)["asked"]
        self.assertTrue(asked["needs_owner"])
        self.no("needs_owner", self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        body = {"percent": 30, "reason": "Regular guest", "approver_id": self.staff[Role.MANAGER].id, "pin": pin}
        self.no("needs_owner", self.cashier, "post", f"bills/{bill['id']}/discounts", body)
        self.ok(self.owner, "post", f"approvals/{asked['id']}/decide", {"approve": True})

    def test_two_requests_together_never_pass_the_owners_limits(self):
        Restaurant.objects.update(owner_approves_discount_percent=25)
        bill = self.draft()
        first, second = (self.discount(bill, percent=percent)["asked"]["id"] for percent in (20, 15))
        self.ok(self.manager, "post", f"approvals/{first}/decide", {"approve": True})
        self.no("needs_owner", self.manager, "post", f"approvals/{second}/decide", {"approve": True})
        # Nor with a small one that the cashier may give alone.
        self.ok(self.manager, "post", f"approvals/{second}/decide", {"approve": False, "note": "One is enough"})
        self.assertTrue(self.discount(bill, percent=8)["asked"]["needs_owner"])
        self.assertEqual(self.ok(self.cashier, "get", f"bills/{bill['id']}")["figures"]["discount"], 4000)

    def test_the_owners_limits_count_again_when_dishes_are_cancelled(self):
        order = self.send(self.open(), (self.dal, 4))
        bill = self.ok(self.cashier, "post", f"orders/{order['id']}/bill")
        asked = self.discount(bill, amount=20000)["asked"]
        self.ok(self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        body = {"items": [{"line_id": order["tickets"][0]["lines"][0]["id"], "quantity": 3}], "reason": "Guests left early"}
        self.ok(self.manager, "post", f"orders/{order['id']}/cancel-dishes", body)
        total = self.ok(self.cashier, "get", f"bills/{bill['id']}")["figures"]["total"]
        Restaurant.objects.update(owner_approves_discount_percent=30)
        self.no("over_limit", self.cashier, "post", f"bills/{bill['id']}/issue", {"total": total})

    def test_only_the_owner_sets_limits(self):
        who = self.staff[Role.CASHIER].id
        for client in (self.cashier, self.manager):
            self.no("not_allowed", client, "put", f"money-rules/people/{who}", {"discount_percent_limit": 50})
            self.no("not_allowed", client, "get", "money-rules")
        self.ok(self.owner, "put", f"money-rules/people/{who}", {"discount_percent_limit": 20, "discount_amount_limit": 50000})
        self.assertEqual(AuditEntry.objects.get(action="discount_limit_changed").details["discount_percent_limit"], ["10.00", "20.00"])
        for bad in (101, -1, 5.555):
            self.no("check_fields", self.owner, "put", f"money-rules/people/{who}", {"discount_percent_limit": bad})

    def test_taking_a_discount_off_again(self):
        bill = self.discount(self.draft(), percent=10)["bill"]
        bill = self.ok(self.cashier, "post", f"bills/{bill['id']}/discounts/{bill['discounts'][0]['id']}/remove")
        self.assertEqual((bill["figures"]["discount"], bill["figures"]["total"], bill["discounts"]), (0, 21000, []))
        self.issue(bill)

    def test_a_limit_lowered_in_the_meantime_counts(self):
        bill = self.discount(self.draft(), percent=10)["bill"]
        Staff.objects.filter(role="cashier").update(discount_percent_limit=5)
        self.no("over_limit", self.cashier, "post", f"bills/{bill['id']}/issue", {"total": bill["figures"]["total"]})


class CancelDishTests(MoneyTestCase):
    def test_a_waiter_asks_and_a_manager_decides(self):
        order = self.send(self.open(), (self.dal, 3))
        line = order["tickets"][0]["lines"][0]["id"]
        body = {"items": [{"line_id": line, "quantity": 2}], "reason": "Guest changed their mind"}
        path = f"orders/{order['id']}/ask-to-cancel"
        self.no("not_allowed", self.waiter, "post", f"orders/{order['id']}/cancel-dishes", body)
        self.no("line_gone", self.waiter, "post", path, {**body, "items": [{"line_id": line, "quantity": 9}]})
        asked = self.ok(self.waiter, "post", path, body)
        self.no("not_allowed", self.waiter, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        self.ok(self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        self.assertEqual(self.ok(self.waiter, "get", f"orders/{order['id']}")["total"], 21000)
        self.assertEqual(self.ok(self.waiter, "get", "approvals/mine")["approvals"][0]["status"], "approved")


class RefundTests(MoneyTestCase):
    def refund(self, bill, body, client=None):
        return self.ok(client or self.cashier, "post", f"bills/{bill['id']}/refunds", body)

    def test_with_no_limit_a_cashier_always_asks(self):
        bill = self.paid()
        body = self.refund_body(2100)
        asked = self.refund(bill, body)["asked"]
        self.refund(bill, body)  # retry
        self.assertEqual((Approval.objects.count(), Refund.objects.count()), (1, 0))
        self.ok(self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        refund = Refund.objects.get()
        self.assertEqual((refund.amount, refund.taxable, refund.tax, refund.by.role), (2100, 2000, 100, "cashier"))
        self.assertRegex(refund.credit_note, r"^RFCN\d\d-\d\d/00001$")
        self.assertIsNone(self.refund(bill, body)["asked"])  # the same key again does nothing
        self.assertEqual(Refund.objects.count(), 1)
        after = self.ok(self.cashier, "get", f"bills/{bill['id']}")
        self.assertEqual((after["due"], after["received"]), (0, 18900))
        self.assertTrue(self.cashier.get(f"/api/refunds/{refund.id}/credit-note.pdf").content.startswith(b"%PDF"))

    def test_a_credit_note_shows_the_gst_of_every_rate(self):
        self.roti.gst_rate = 18
        self.roti.save()
        bill = self.paid((self.dal, 1), (self.roti, 1))
        self.ok(self.manager, "post", f"bills/{bill['id']}/refunds", self.refund_body(10001))
        refund = Refund.objects.get()
        rows = credited_taxes(refund)
        self.assertEqual([rate for rate, *_ in rows], [5, 18])
        self.assertEqual(sum(row[1] for row in rows), refund.taxable)
        self.assertEqual(sum(sum(row[2:]) for row in rows), refund.tax)
        for rate, taxable, cgst, sgst, _ in rows:
            self.assertAlmostEqual(taxable * rate / 100, cgst + sgst, delta=2)
            self.assertLessEqual(cgst - sgst, 1)
        self.assertTrue(self.cashier.get(f"/api/refunds/{refund.id}/credit-note.pdf").content.startswith(b"%PDF"))

    def test_the_limit_counts_everything_given_back_on_a_bill(self):
        Restaurant.objects.update(refund_limit=3000)
        bill = self.paid()
        self.assertIsNone(self.refund(bill, self.refund_body(2000))["asked"])
        self.assertIsNotNone(self.refund(bill, self.refund_body(2000))["asked"])

    def test_a_managers_own_refund_goes_through_unless_it_needs_the_owner(self):
        bill = self.paid()
        self.assertIsNone(self.refund(bill, self.refund_body(5000), client=self.manager)["asked"])
        Restaurant.objects.update(owner_approves_refund=10000)
        asked = self.refund(bill, self.refund_body(5001), client=self.manager)["asked"]
        self.assertTrue(asked["needs_owner"])
        self.no("own_request", self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        self.ok(self.owner, "post", f"approvals/{asked['id']}/decide", {"approve": True})

    def test_two_requests_together_can_need_the_owner(self):
        Restaurant.objects.update(owner_approves_refund=10000)
        bill = self.paid()
        asked = [self.refund(bill, self.refund_body(6000))["asked"] for _ in range(2)]
        self.assertEqual([a["needs_owner"] for a in asked], [False, False])
        self.ok(self.manager, "post", f"approvals/{asked[0]['id']}/decide", {"approve": True})
        self.no("needs_owner", self.manager, "post", f"approvals/{asked[1]['id']}/decide", {"approve": True})
        self.ok(self.owner, "post", f"approvals/{asked[1]['id']}/decide", {"approve": True})
        self.assertEqual(Refund.objects.count(), 2)

    def test_a_bill_that_went_back_completely_leaves_nothing(self):
        """Also when it was rounded, and also in several parts."""
        self.dal.price = 19990
        self.dal.save()
        day = Restaurant.current().day_of()
        for table, parts in ((self.t1, [21000]), (self.t3, [1, 7001, 6999, 6999])):
            bill = self.paid(table=table)
            self.assertNotEqual(bill["figures"]["rounding"], 0)
            for amount in parts:
                self.ok(self.manager, "post", f"bills/{bill['id']}/refunds", self.refund_body(amount))
            money = figures(day, day)
            self.assertEqual((money["revenue"], money["gst"]), (0, 0), parts)
        self.assertEqual(sum(amounts.get("Sales", 0) for *_, amounts in entries(day, day)), 0)  # and the journal still balances

    def test_undoing_a_payment_leaves_the_bill_unpaid(self):
        Restaurant.objects.update(refund_limit=1000000)
        bill = self.pay(self.issue(self.draft()), 10000)
        self.no("not_paid", self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(100))
        after = self.refund(bill, self.refund_body(10000, lowers_bill=False))["bill"]
        self.assertEqual((after["due"], after["received"], after["refunds"][0]["credit_note"]), (21000, 0, ""))
        after = self.pay(after, method="card")
        self.assertEqual(after["due"], 0)
        after = self.refund(after, self.refund_body(21000, "card", lowers_bill=False))["bill"]
        self.assertEqual((after["due"], after["order"]["is_paid"]), (21000, False))
        self.ok(self.cashier, "post", f"bills/{bill['id']}/cancel", {"reason": "Guest left"})

    def test_money_goes_back_the_way_it_came_and_never_more(self):
        Restaurant.objects.update(refund_limit=1000000)
        bill = self.paid()
        self.no("too_much", self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(100, "card"))
        self.no("too_much", self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(21001))
        self.refund(bill, self.refund_body(21000))
        self.no("too_much", self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(1))

    def test_a_paid_bill_is_voided_once_all_its_money_went_back(self):
        Restaurant.objects.update(refund_limit=1000000)
        bill = self.paid()
        void = lambda code=None: (self.no if code else self.ok)(
            *filter(None, [code]), self.manager, "post", f"bills/{bill['id']}/cancel", {"reason": "Mistake"}
        )  # noqa: E731
        void("has_payments")
        self.refund(bill, self.refund_body(21000))
        after = void()["bill"]
        self.assertEqual((after["status"], after["is_void"], after["cancel_reason"], after["order"]["is_paid"]), ("issued", True, "Mistake", True))
        void("wrong_state")
        self.assertEqual(Bill.objects.get(pk=bill["id"]).cancelled_by, self.staff[Role.MANAGER])

    def test_a_manager_asks_the_owner_to_change_the_limit(self):
        asked = self.ok(self.manager, "post", "refund-limit/ask", {"amount": 20000, "reason": "Too many small requests"})
        self.no("needs_owner", self.manager_two(), "post", f"approvals/{asked['id']}/decide", {"approve": True})
        self.ok(self.owner, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        self.assertEqual(self.ok(self.manager, "get", "refund-limit"), {"refund_limit": 20000})

    def manager_two(self):
        make_staff(Role.MANAGER, "manager2")
        return self.client_for("manager2")
