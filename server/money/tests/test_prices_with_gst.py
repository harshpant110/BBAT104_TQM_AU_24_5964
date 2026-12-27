"""Menu prices that have GST inside: the guest pays exactly the price on the menu."""

from guests.api import sums_dict
from money.models import Bill
from money.reports import figures
from restaurant.models import Restaurant

from .base import MoneyTestCase


class InsideTests(MoneyTestCase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        Restaurant.objects.update(prices_with_gst=True)

    def test_a_bill_comes_to_the_menu_price(self):
        draft = self.draft()
        self.assertEqual(
            {k: draft["figures"][k] for k in ("items_total", "gst_inside", "taxable", "rounding", "total")},
            {"items_total": 20000, "gst_inside": 952, "taxable": 19048, "rounding": 0, "total": 20000},
        )
        self.assertEqual(draft["taxes"], [{"rate": "5.00", "taxable": 19048, "cgst": 476, "sgst": 476, "igst": 0}])
        bill = Bill.objects.get(pk=self.pay(self.issue(draft))["id"])
        self.assertEqual((bill.total, bill.taxable, bill.cgst, bill.sgst, bill.gst_inside), (20000, 19048, 476, 476, 952))
        self.assertEqual(sum(line.taxable for line in bill.lines.all()), 19048)
        self.assertEqual((sums_dict(bill)["dishes"], sums_dict(bill)["taxable"]), (20000, 19048))
        day = Restaurant.current().day_of()
        self.assertEqual((figures(day, day)["revenue"], figures(day, day)["gst"], figures(day, day)["collected"]), (19048, 952, 20000))

    def test_a_discount_and_a_refund(self):
        draft = self.draft()
        self.ok(self.cashier, "post", f"bills/{draft['id']}/discounts", {"percent": 10, "reason": "Regular guest"})
        bill = self.pay(self.issue(self.ok(self.cashier, "get", f"bills/{draft['id']}")))
        self.assertEqual(
            (bill["figures"]["total"], bill["figures"]["discount"], bill["figures"]["taxable"], bill["figures"]["gst_inside"]), (18000, 2000, 17142, 858)
        )
        self.ok(self.manager, "post", f"bills/{bill['id']}/refunds", self.refund_body(18000))
        day = Restaurant.current().day_of()
        self.assertEqual((figures(day, day)["revenue"], figures(day, day)["gst"]), (0, 0))

    def test_what_a_dish_leaves_over_is_without_gst(self):
        rows = {row["name"]: row for row in self.ok(self.manager, "get", "stock/recipes")["dishes"]}
        self.assertEqual(rows[self.dal.name]["price"], 19048)


class SwitchTests(MoneyTestCase):
    def test_only_the_owner_and_only_without_open_orders(self):
        rules = self.ok(self.owner, "get", "money-rules")["rules"]
        self.assertFalse(rules["prices_with_gst"])
        self.no("not_allowed", self.manager, "put", "money-rules", {**rules, "prices_with_gst": True})
        draft = self.draft()
        self.no("orders_open", self.owner, "put", "money-rules", {**rules, "prices_with_gst": True})
        self.ok(self.owner, "put", "money-rules", rules)  # anything else can still be saved
        before = self.pay(self.issue(draft))
        self.assertTrue(self.ok(self.owner, "put", "money-rules", {**rules, "prices_with_gst": True})["rules"]["prices_with_gst"])
        # An issued bill stays as it was written.
        self.assertEqual(self.ok(self.cashier, "get", f"bills/{before['id']}")["figures"], before["figures"])
        self.assertEqual(self.draft(table=self.t1)["figures"]["total"], 20000)
