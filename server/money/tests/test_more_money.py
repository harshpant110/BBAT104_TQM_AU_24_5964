"""Paying later, more ways to pay, GST details, limits, and handing a till over."""

import io
import uuid
from datetime import date, timedelta

from openpyxl import load_workbook

from money.models import Bill, BillLine, Shift
from people.models import AuditEntry
from people.permissions import Role
from people.tests.helpers import make_staff
from restaurant.models import Restaurant
from restaurant.words import whatsapp
from service.models import Dish, Order
from stock.models import Item, Move, Recipe, RecipeLine

from .base import MoneyTestCase


class PayLaterTests(MoneyTestCase):
    def known(self, bill, name="Nila Bose", phone="98765 43210"):
        return self.ok(self.cashier, "put", f"bills/{bill['id']}", {"customer_name": name, "customer_phone": phone})

    def test_a_known_guest_pays_later(self):
        bill = self.issue(self.known(self.draft()))
        self.pay(bill, 6000)
        self.kitchen("ready", bill["order"]["id"])
        path = f"bills/{bill['id']}/pay-later"
        self.assertIsNotNone(self.ok(self.cashier, "post", path)["on_account_at"])
        self.ok(self.cashier, "post", path)  # a second tap
        self.assertEqual(AuditEntry.objects.filter(action="bill_on_account").count(), 1)
        self.assertEqual(Order.objects.get().status, "closed")  # the table is free
        self.assertEqual(self.ok(self.manager, "get", f"days/{self.day()}")["open"]["unpaid_bills"], 0)

        self.issue(self.known(self.draft(table=self.t1), "Nila B", "+91 9876543210"))
        self.issue(self.draft(table=None))
        owed = self.ok(self.cashier, "get", "owed")
        self.assertEqual((owed["owed"], owed["known"]), (15000 + 21000 + 21000, 1))
        nila = owed["people"][0]
        self.assertEqual((nila["name"], nila["owed"], len(nila["bills"])), ("Nila B", 36000, 2))
        self.assertTrue(nila["reminder"].startswith("https://wa.me/919876543210?text=Hello%20Nila%20B"))
        self.assertEqual(self.ok(self.cashier, "get", "owed", {"state": "part_paid"})["owed"], 15000)
        self.assertEqual(self.ok(self.cashier, "get", "owed", {"state": "unpaid", "text": "nila"})["owed"], 21000)

        mine = self.ok(self.owner, "get", "owed", {"text": "nila"})  # the Owner sees what is owed, never who
        self.assertEqual(mine["owed"], 57000)
        self.assertNotIn("Nila", str(mine))
        self.assertNotIn("98765", str(mine))

        paid = self.pay(self.ok(self.cashier, "get", f"bills/{bill['id']}"), method="bank", reference="UTR 1")
        self.assertEqual((paid["due"], Order.objects.order_by("id").first().is_paid), (0, True))
        self.assertEqual([p["owed"] for p in self.ok(self.cashier, "get", "owed", {"state": "paid"})["people"]], [0])

    def test_only_for_guests_with_a_name_and_a_number(self):
        bill = self.issue(self.known(self.draft(), phone=""))
        self.no("who_owes", self.cashier, "post", f"bills/{bill['id']}/pay-later")
        self.no("not_allowed", self.owner, "post", f"bills/{bill['id']}/pay-later")
        paid = self.pay(self.issue(self.known(self.draft(table=self.t1))))
        self.no("paid", self.cashier, "post", f"bills/{paid['id']}/pay-later")

    def test_stock_goes_down_once(self):
        lentils = Item.objects.create(name="Lentils", unit="g")
        recipe = Recipe.objects.create(dish=self.dal)
        RecipeLine.objects.create(recipe=recipe, item=lentils, typed=150, amount=150)
        bill = self.issue(self.known(self.draft()))
        self.ok(self.cashier, "post", f"bills/{bill['id']}/pay-later")
        self.pay(self.ok(self.cashier, "get", f"bills/{bill['id']}"))
        self.assertEqual(sum(Move.objects.values_list("amount", flat=True)), -150)

    def test_whatsapp_link(self):
        self.assertEqual(whatsapp("+91 98765 43210", "A & b"), "https://wa.me/919876543210?text=A%20%26%20b")
        self.assertEqual(whatsapp("098765 43210", "x"), "https://wa.me/919876543210?text=x")


class RulesTests(MoneyTestCase):
    def test_every_way_to_pay_on_one_bill(self):
        bill = self.issue(self.draft())
        for method in ("wallet", "bank", "other", "card"):
            bill = self.pay(bill, 5000, method=method)
        self.no("check_fields", self.cashier, "post", f"bills/{bill['id']}/payments", {"key": str(uuid.uuid4()), "method": "online", "amount": 1000})
        self.no("too_much", self.cashier, "post", f"bills/{bill['id']}/payments", {"key": str(uuid.uuid4()), "method": "card", "amount": 1001})
        self.assertEqual(self.pay(bill, 1000)["due"], 0)

    def test_the_ceiling_for_discounts_holds_for_everybody(self):
        Restaurant.objects.update(most_discount_percent=25, discount_needs_reason=False)
        bill = self.draft()
        path = f"bills/{bill['id']}/discounts"
        self.no("over_ceiling", self.cashier, "post", path, {"percent": 26, "reason": "Regular"})
        self.assertIsNone(self.ok(self.cashier, "post", path, {"percent": 10})["asked"])  # no reason needed any more
        self.no("over_ceiling", self.cashier, "post", path, {"percent": 16, "reason": "Regular"})  # together they are too much
        self.assertIsNotNone(self.ok(self.cashier, "post", path, {"percent": 15, "reason": "Regular"})["asked"])
        Restaurant.objects.update(discount_needs_reason=True)
        self.no("no_reason", self.cashier, "post", f"bills/{self.draft(table=self.t1)['id']}/discounts", {"percent": 5})

    def test_a_fixed_service_charge(self):
        both = {"service_charge_percent": 5, "service_charge_amount": 3000, "round_to_rupee": True, "kitchen_target_minutes": 20}
        self.no("check_fields", self.manager, "put", "service-settings", both)
        self.ok(self.manager, "put", "service-settings", {**both, "service_charge_percent": 0})
        bill = self.draft()
        self.assertEqual(bill["figures"]["service_charge"], 0)  # only when the guests agree
        bill = self.ok(self.cashier, "put", f"bills/{bill['id']}", {"with_service_charge": True})
        self.assertEqual(self.issue(bill)["figures"]["total"], 24000)

    def test_a_waiter_may_cancel_a_little_alone(self):
        Restaurant.objects.update(cancel_limit=45000)
        order = self.send(self.open(), (self.dal, 3))
        line = order["tickets"][0]["lines"][0]["id"]
        path = f"orders/{order['id']}/ask-to-cancel"
        self.assertIsNone(self.ok(self.waiter, "post", path, {"items": [{"line_id": line, "quantity": 2}], "reason": "Wrong dish"}))
        asked = self.ok(self.waiter, "post", path, {"items": [{"line_id": line, "quantity": 1}], "reason": "Wrong dish"})
        self.assertEqual(asked["status"], "waiting")  # with the first two it is above the limit
        self.assertEqual(AuditEntry.objects.filter(action="dishes_cancelled").count(), 1)


class GstTests(MoneyTestCase):
    def test_codes_and_kinds_of_supply_stay_on_the_bill(self):
        Dish.objects.filter(pk=self.dal.pk).update(hsn="21069099")
        Dish.objects.filter(pk=self.roti.pk).update(supply="exempt")
        bill = self.issue(self.draft((self.dal, 1), (self.roti, 1)))
        self.assertEqual([t["taxable"] for t in bill["taxes"]], [20000])  # nothing on the exempt dish
        self.assertEqual(list(BillLine.objects.values_list("hsn", "supply")), [("21069099", "taxable"), ("996331", "exempt")])
        self.assertTrue(self.cashier.get(f"/api/bills/{bill['id']}/invoice.pdf").content.startswith(b"%PDF"))

    def test_the_state_decides_how_gst_is_split(self):
        self.assertEqual(self.draft()["taxes"][0]["cgst"], 500)
        Restaurant.objects.update(supply_state="29")
        bill = self.issue(self.draft(table=self.t1))
        self.assertEqual((bill["taxes"][0]["igst"], bill["taxes"][0]["cgst"]), (1000, 0))
        self.assertEqual(Bill.objects.get(pk=bill["id"]).seller["state"], "Karnataka (29)")

    def test_no_gst_before_the_registration_counts(self):
        today = Restaurant.current().day_of()
        Restaurant.objects.update(gst_since=today + timedelta(days=1))
        bill = self.issue(self.draft())
        self.assertEqual((bill["taxes"], bill["figures"]["total"]), ([], 20000))
        self.assertEqual(Bill.objects.get().seller["gstin"], "")
        Restaurant.objects.update(gst_since=today)
        self.assertEqual(self.draft(table=self.t1)["figures"]["total"], 21000)

    def test_only_real_codes(self):
        saved = self.ok(self.owner, "get", "restaurant")
        for wrong in ({"hsn": "99633"}, {"supply_state": "25"}, {"gst_since": "1999-01-01"}):
            self.no("check_fields", self.owner, "put", "restaurant", {**saved, **wrong})
        self.assertEqual(self.ok(self.owner, "put", "restaurant", {**saved, "supply_state": "29", "gst_since": str(date(2025, 4, 1))})["supply_state"], "29")


class HandOverTests(MoneyTestCase):
    def test_the_next_cashier_gets_the_drawer_and_the_open_bills(self):
        other = make_staff(Role.CASHIER, username="noor")
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 100000})
        self.pay(self.issue(self.draft()), method="cash")
        open_bill = self.issue(self.draft(table=self.t1))
        till = self.ok(self.cashier, "get", "till")
        self.assertEqual([b["due"] for b in till["open_bills"]], [21000])  # said before the count
        self.assertIn("Cashier Person", str(till["cashiers"]))
        waiter = self.staff[Role.WAITER].id
        self.no("no_cashier", self.cashier, "post", "till/count", {"counted": 121000, "next_cashier_id": waiter})
        self.no("no_cashier", self.cashier, "post", "till/count", {"counted": 121000, "next_cashier_id": self.staff[Role.CASHIER].id})
        shift = self.ok(self.cashier, "post", "till/count", {"counted": 121000, "next_cashier_id": other.id})
        noor = self.client_for("noor")
        self.assertIsNone(self.ok(noor, "get", "till")["handed_over"])  # not before a Manager agreed
        self.ok(self.manager, "post", f"tills/counts/{shift['counts'][0]['id']}/decide", {"approve": True})
        self.assertEqual(self.ok(noor, "get", "till")["handed_over"], {"from": self.staff[Role.CASHIER].full_name, "amount": 121000})
        self.assertEqual(Bill.objects.get(pk=open_bill["id"]).cashier, other)
        self.assertEqual(self.ok(noor, "post", "till/open", {"opening_cash": 121000})["taken_over"]["amount"], 121000)
        self.assertIsNone(self.ok(noor, "get", "till")["handed_over"])
        self.assertEqual(Shift.objects.filter(follows=None).count(), 1)

    def test_a_bill_of_a_cancelled_order_is_not_open_any_more(self):
        bill = self.draft()
        self.ok(self.manager, "post", f"orders/{bill['order']['id']}/cancel", {"reason": "They left"})
        self.assertEqual(self.ok(self.cashier, "get", "till")["open_bills"], [])

    def test_the_settlement_as_a_spreadsheet(self):
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 50000})
        bill = self.draft()
        self.ok(self.cashier, "post", f"bills/{bill['id']}/discounts", {"percent": 10, "reason": "Regular"})
        self.pay(self.issue(self.ok(self.cashier, "get", f"bills/{bill['id']}")), method="cash")
        shift = self.ok(self.cashier, "post", "till/count", {"counted": 68000, "note": "=1+1"})
        path = f"/api/tills/{shift['id']}/settlement.xlsx"
        rows = [row for row in load_workbook(io.BytesIO(self.cashier.get(path).content)).active.iter_rows(values_only=True)]
        found = {row[0]: row[1:] for row in rows if row[0]}
        self.assertEqual(found["Discounts"][:2], (1, 20))
        self.assertEqual((found["Expected"][1], found["Counted"][1], found["Difference"][1]), (689, 680, -9))
        self.assertEqual(found["Counted"][3], "'=1+1")
        self.assertIn(b"Expected,,689", self.manager.get(path.replace("xlsx", "csv")).content)
        make_staff(Role.CASHIER, username="noor")
        self.assertEqual(self.client_for("noor").get(path).status_code, 404)  # somebody else's till
