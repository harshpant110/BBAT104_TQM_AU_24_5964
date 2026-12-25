"""The bill and its payment in one step, and the look at the sums before it."""

import uuid

from money.models import Bill, Discount, Payment, Voucher
from people.models import AuditEntry
from reports import desk
from restaurant.models import Restaurant
from service.models import Order

from .base import MoneyTestCase


class CheckoutCase(MoneyTestCase):
    def setUp(self):
        super().setUp()
        self.order = self.send(self.open(table=self.t3), (self.dal, 1))["id"]  # ₹200 and 5% GST: ₹210

    def look(self, client=None, **more):
        return self.ok(client or self.cashier, "post", f"orders/{self.order}/checkout/look", more)

    def body(self, total, *payments, **more):
        return {"total": total, "payments": [{"key": str(uuid.uuid4()), "method": method, "amount": amount} for method, amount in payments], **more}

    def finish(self, *args, client=None, **more):
        return self.ok(client or self.cashier, "post", f"orders/{self.order}/checkout", self.body(*args, **more))

    def refused(self, *args, client=None, **more):
        return self.call(client or self.cashier, "post", f"orders/{self.order}/checkout", self.body(*args, **more))

    def test_looking_keeps_nothing(self):
        before = AuditEntry.objects.count()
        found = self.look(discounts=[{"percent": "10"}], reason="Regular guest")
        self.assertEqual((found["figures"]["total"], found["figures"]["discount"], found["needs_approval"]), (18900, 2000, False))
        self.assertFalse(Bill.objects.exists() or Discount.objects.exists())
        self.assertEqual(AuditEntry.objects.count(), before)

    def test_what_was_seen_is_what_is_charged(self):
        seen = self.look(discounts=[{"percent": "10"}], reason="Regular guest")["figures"]["total"]
        bill = self.finish(seen, ("upi", seen), discounts=[{"percent": "10"}], reason="Regular guest")
        self.assertEqual((bill["figures"]["total"], bill["due"], bill["status"]), (18900, 0, "issued"))
        self.assertTrue(Order.objects.get(pk=self.order).is_paid)

    def test_part_of_it_now_and_the_rest_later(self):
        bill = self.finish(21000, ("upi", 10000))
        self.assertEqual((bill["received"], bill["due"]), (10000, 11000))
        found = self.look()
        self.assertEqual((found["locked"], found["due"]), (True, 11000))
        self.assertEqual(self.finish(21000, ("card", 11000))["due"], 0)

    def test_the_same_tap_twice_pays_once(self):
        body = self.body(21000, ("upi", 21000))
        for _ in range(2):
            self.ok(self.cashier, "post", f"orders/{self.order}/checkout", body)
        self.assertEqual(Payment.objects.count(), 1)

    def test_too_much_discount_needs_a_manager(self):
        wanted = {"discounts": [{"percent": "20"}], "reason": "Late food"}
        self.assertTrue(self.look(**wanted)["needs_approval"])
        answer = self.refused(16800, ("upi", 16800), **wanted)
        self.assertEqual((answer.status_code, answer.json()["code"]), (409, "needs_approval"))
        self.assertFalse(Bill.objects.exists() or Payment.objects.exists())
        pin, manager = self.pin(self.manager), self.staff["manager"].id
        self.assertEqual(self.finish(16800, ("upi", 16800), approver_id=manager, pin=pin, **wanted)["due"], 0)
        self.assertEqual(Discount.objects.get().approval.decided_by_id, manager)

    def test_an_approved_request_stays_on_the_bill(self):
        bill = self.ok(self.cashier, "post", f"orders/{self.order}/bill")
        asked = self.ok(self.cashier, "post", f"bills/{bill['id']}/discounts", {"percent": "20", "reason": "Late food"})["asked"]
        self.ok(self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        self.assertEqual((self.look()["figures"]["total"], self.look()["needs_approval"]), (16800, False))
        self.assertEqual(self.finish(16800, ("upi", 16800))["due"], 0)

    def test_a_small_discount_beside_an_approved_one_is_not_lost(self):
        bill = self.ok(self.cashier, "post", f"orders/{self.order}/bill")
        line = Order.objects.get(pk=self.order).lines.get()
        asked = self.ok(self.cashier, "post", f"bills/{bill['id']}/discounts", {"percent": "20", "reason": "Late food"})["asked"]
        self.assertIsNone(self.ok(self.cashier, "post", f"bills/{bill['id']}/discounts", {"line_id": line.id, "amount": 1000, "reason": "Late food"})["asked"])
        self.ok(self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        # The screen starts with what is there, and sends it back
        there = self.ok(self.cashier, "get", f"orders/{self.order}/checkout")["discounts"]
        self.assertEqual(there, [{"line_id": line.id, "percent": None, "amount": 1000, "reason": "Late food"}])
        self.assertEqual(self.look(discounts=[{"line_id": line.id, "amount": 1000}], reason="Late food")["figures"]["discount"], 1000 + 3800)

    def test_a_changed_order_is_not_charged_blindly(self):
        self.send({"id": self.order}, (self.dal, 1))
        self.assertEqual(self.refused(21000, ("upi", 21000)).json()["code"], "total_changed")
        self.assertFalse(Payment.objects.exists())

    def test_a_voucher_and_one_that_is_wrong(self):
        Voucher.objects.create(code="SAVE50", amount=5000, made_by=self.staff["manager"])
        self.assertEqual(self.look(voucher="save50")["figures"]["discount"], 5000)
        self.assertIn("no coupon", self.look(voucher="NOPE")["voucher_problem"])
        self.assertEqual(self.finish(15800, ("upi", 15800), voucher="SAVE50")["due"], 0)

    def test_who_may_not_take_money(self):
        for client in (self.waiter, self.owner):
            self.assertEqual(self.refused(21000, client=client).status_code, 403)
            self.assertEqual(self.call(client, "post", f"orders/{self.order}/checkout/look", {}).status_code, 403)

    def test_the_figures_of_the_first_page(self):
        self.finish(21000, ("upi", 10000))
        sales = self.ok(self.manager, "get", "workspace")["sales"]
        self.assertEqual((sales["revenue"]["today"], sales["part_paid"]), (0, {"count": 1, "due": 11000}))
        self.finish(21000, ("upi", 11000))
        sales = self.ok(self.manager, "get", "workspace")["sales"]
        self.assertEqual((sales["revenue"], sales["part_paid"]["count"]), ({"today": 21000, "week": 21000, "month": 21000}, 0))
        bill = Bill.objects.get()
        self.ok(self.manager, "post", f"bills/{bill.id}/refunds", self.refund_body(5000))
        self.assertEqual(desk.settled(Restaurant.current().day_of(), Restaurant.current().day_of()), 16000)
        self.assertEqual(self.ok(self.manager, "get", "workspace/trends", {"days": 7})["days"][-1]["revenue"], 16000)
        self.assertIsNone(self.ok(self.waiter, "get", "workspace")["sales"])
        self.assertIsNone(self.ok(self.waiter, "get", "workspace")["limits"])
        self.assertEqual(self.ok(self.cashier, "get", "workspace")["limits"]["discount_percent"], "10.00")


class OrderWindowTests(MoneyTestCase):
    def test_the_sums_before_and_after_the_bill(self):
        order = self.send(self.open(), (self.dal, 2))
        before = self.ok(self.waiter, "get", f"orders/{order['id']}/sums")
        self.assertEqual((before["total"], before["items_total"] + before["tax"]), (42000, 42000))
        self.assertIsNone(self.ok(self.cashier, "get", f"orders/{order['id']}/bill")["bill"])
        bill = self.issue(self.ok(self.cashier, "post", f"orders/{order['id']}/bill"))
        self.assertEqual(self.ok(self.waiter, "get", f"orders/{order['id']}/sums"), before)
        self.assertEqual(self.ok(self.cashier, "get", f"orders/{order['id']}/bill")["bill"]["id"], bill["id"])

    def test_the_guest_and_the_note(self):
        order = self.send(self.open(), (self.dal, 1))
        changed = self.ok(self.waiter, "put", f"orders/{order['id']}/details", {"guest_name": "Asha", "note": "Window"})
        self.assertEqual((changed["guest_name"], changed["note"]), ("Asha", "Window"))
        self.no("not_allowed", self.chef, "put", f"orders/{order['id']}/details", {"guest_name": "X"})
        self.issue(self.ok(self.cashier, "post", f"orders/{order['id']}/bill"))
        self.assertEqual(self.call(self.waiter, "put", f"orders/{order['id']}/details", {"guest_name": "X"}).status_code, 409)

    def test_a_waiter_asks_to_cancel_the_whole_order(self):
        order = self.send(self.open(), (self.dal, 2))
        lines = [{"line_id": line["id"], "quantity": line["quantity"]} for ticket in order["tickets"] for line in ticket["lines"]]
        asked = self.ok(self.waiter, "post", f"orders/{order['id']}/ask-to-cancel", {"items": lines, "reason": "Guest left", "whole": True})
        self.assertEqual(asked["status"], "waiting")
        self.assertEqual(self.ok(self.waiter, "get", f"orders/{order['id']}")["status"], "open")
        self.ok(self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        self.assertEqual(self.ok(self.waiter, "get", f"orders/{order['id']}")["status"], "cancelled")
