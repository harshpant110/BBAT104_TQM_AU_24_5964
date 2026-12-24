import uuid

from money.models import Bill, Payment
from service.models import Order

from .base import MoneyTestCase


class QuickOrderTests(MoneyTestCase):
    def quick(self, *wanted, **more):
        return {"key": str(uuid.uuid4()), "kind": "takeaway", "items": self.items(*wanted), **more}

    def test_a_cashier_does_it_all_in_one_go(self):
        body = self.quick((self.dal, 1), kind="dine_in", table_id=self.t3.id, guests=2, method="upi", total=21000)
        self.assertEqual(self.ok(self.cashier, "post", "quick-orders/sum", {"items": body["items"]}), {"items_total": 20000, "discount": 0, "gst_inside": 0, "gst": 1000, "rounding": 0, "total": 21000, "upi": None})
        for _ in range(2):  # a second tap changes nothing
            done = self.ok(self.cashier, "post", "quick-orders", body)
        self.assertEqual((done["bill"]["due"], done["order"]["is_paid"], done["order"]["progress"]["kitchen"]), (0, True, 1))
        self.assertEqual((Order.objects.count(), Bill.objects.count(), Payment.objects.get().method), (1, 1, "upi"))

    def test_nothing_is_left_when_the_price_changed(self):
        self.no("total_changed", self.cashier, "post", "quick-orders", self.quick((self.dal, 1), method="card", total=20000))
        self.assertEqual((Order.objects.count(), Bill.objects.count()), (0, 0))

    def test_never_cash_and_never_a_waiter_with_money(self):
        self.no("check_fields", self.cashier, "post", "quick-orders", self.quick((self.dal, 1), method="cash", total=21000))
        self.no("not_allowed", self.waiter, "post", "quick-orders", self.quick((self.dal, 1), method="upi", total=21000))
        self.no("not_allowed", self.chef, "post", "quick-orders", self.quick((self.dal, 1)))
        self.no("not_your_table", self.waiter, "post", "quick-orders", self.quick((self.dal, 1), kind="dine_in", table_id=self.t2.id))
        sent = self.ok(self.waiter, "post", "quick-orders", self.quick((self.dal, 2)))
        self.assertIsNone(sent["bill"])
        [waiting] = self.ok(self.cashier, "get", "billing")["orders"]
        self.assertTrue(waiting["bill_asked"])
