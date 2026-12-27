"""What was missing beside the old screens: looking at the sums before the bill, one more round after it, and lists by kind."""

import uuid
from datetime import timedelta
from unittest import mock

from django.test import Client
from django.utils import timezone

from money import pdf
from money.models import Bill, Payment
from people.models import Staff
from people.permissions import Role
from service.models import Order, Table, Ticket

from .base import MoneyTestCase


def words(slip):
    """What stands on the paper."""
    said = []
    with (
        mock.patch.object(pdf.Slip, "text", lambda self, text, **_: said.append(text)),
        mock.patch.object(pdf.Slip, "pair", lambda self, a, b, **_: said.append(f"{a}: {b}")),
    ):
        slip()
    return said


class BeforeTheBill(MoneyTestCase):
    def test_the_sums_so_far_need_no_bill_and_are_no_tax_invoice(self):
        order = self.send(self.open(), (self.dal, 2), (self.roti, 1))
        for client in (self.waiter, self.cashier, self.manager):
            got = client.get(f"/api/orders/{order['id']}/so-far.pdf")
            self.assertEqual((got.status_code, got["Content-Type"]), (200, "application/pdf"))
        self.assertEqual(self.client_for(Role.CHEF).get(f"/api/orders/{order['id']}/so-far.pdf").status_code, 403)
        other = self.client_for("waiter2")
        self.assertEqual(other.get(f"/api/orders/{order['id']}/so-far.pdf").status_code, 404)  # another waiter's table
        self.assertFalse(Bill.objects.exists())
        paper = words(lambda: pdf.so_far(Order.objects.get()))
        self.assertIn("Your bill so far", paper)
        self.assertIn("Not a tax invoice. That comes when you pay.", paper)
        self.assertIn("Total so far: ₹452", paper)  # 430 and 5% GST, in whole rupees

    def test_the_draft_with_its_discount_is_what_the_paper_says(self):
        bill = self.draft((self.dal, 2))
        self.ok(self.cashier, "post", f"bills/{bill['id']}/discounts", {"percent": 10, "reason": "Regular guest"})
        self.assertIn("Total so far: ₹378", words(lambda: pdf.so_far(Order.objects.get())))
        self.issue(self.ok(self.cashier, "get", f"bills/{bill['id']}"))
        self.assertEqual(self.cashier.get(f"/api/orders/{bill['order']['id']}/so-far.pdf").status_code, 404)  # now there is a real one

    def test_the_guests_see_the_draft_on_their_phone_and_save_the_bill(self):
        bill = self.draft((self.dal, 1))
        link = self.ok(self.cashier, "get", f"bills/{bill['id']}/guest-link")["link"]
        path, guest = "/api/site/bills/" + link.rsplit("/bill/")[1], Client()
        seen = guest.get(path).json()
        self.assertEqual((seen["status"], seen["number"], seen["can_pay"], seen["sums"]["total"]), ("draft", "", False, 21000))
        self.assertEqual([line["name"] for line in seen["lines"]], ["Dal"])
        self.assertEqual(guest.get(path + "/bill.pdf").status_code, 404)
        self.assertEqual(guest.post(path + "/pay", {"method": "upi"}, content_type="application/json").status_code, 404)
        issued = self.issue(bill)
        self.assertEqual(guest.get(path).json()["number"], issued["number"])
        self.assertEqual(guest.get(path + "/bill.pdf")["Content-Type"], "application/pdf")

    def test_the_legal_name_and_state_of_a_firm_stand_on_the_bill(self):
        bill = self.draft()
        self.ok(
            self.cashier,
            "put",
            f"bills/{bill['id']}",
            {"customer_name": "Asha", "customer_gstin": "29AAPFU0939F1ZR", "customer_firm": "Lakeview Foods Pvt Ltd"},
        )
        issued = self.issue(self.ok(self.cashier, "get", f"bills/{bill['id']}"))
        self.assertEqual((issued["customer_firm"], issued["customer_state"]), ("Lakeview Foods Pvt Ltd", "Karnataka"))
        paper = words(lambda: pdf.invoice(Bill.objects.get()))
        self.assertIn("Legal name: Lakeview Foods Pvt Ltd", paper)
        self.assertIn("State: Karnataka (29)", paper)
        # Eaten here is taxed here: CGST and SGST, also for a firm from another state (IGST Act, section 12(4)).
        tax = issued["taxes"][0]
        self.assertTrue(tax["cgst"] and tax["sgst"] and not tax["igst"])
        self.assertEqual((self.ok(self.owner, "get", f"bills/{bill['id']}")["customer_firm"]), "")


class OneMoreRound(MoneyTestCase):
    def beside(self, order, client=None, key=None):
        return self.ok(client or self.waiter, "post", f"orders/{order['id']}/beside", {"key": key or str(uuid.uuid4())})

    def test_after_the_bill_the_table_orders_again_on_a_bill_of_its_own(self):
        first = self.issue(self.draft((self.dal, 1), table=self.t1))
        order, key = first["order"], str(uuid.uuid4())
        self.no("already_billed", self.waiter, "post", f"orders/{order['id']}/send", {"key": str(uuid.uuid4()), "items": self.items((self.roti, 1))})
        second = self.beside(order, key=key)
        self.assertEqual(self.beside(order, key=key)["id"], second["id"])  # a double tap
        self.assertEqual((second["place"], second["is_billed"]), (f"Table {self.t1.name}", False))
        self.send(second, (self.roti, 2))
        bill = self.issue(self.ok(self.cashier, "post", f"orders/{second['id']}/bill"))
        self.assertEqual((bill["figures"]["total"], bill["number"] != first["number"]), (6300, True))
        self.assertEqual(Bill.objects.get(pk=first["id"]).total, first["figures"]["total"])  # the first bill stays as it was
        table = next(t for t in self.ok(self.manager, "get", "tables")["tables"] if t["id"] == self.t1.id)
        self.assertEqual([(o["id"], o["total"]) for o in (table["order"], *table["more_orders"])], [(order["id"], 21000), (second["id"], 6300)])

    def test_two_orders_at_a_table_without_a_bill_and_whose_table_it_is(self):
        order = self.send(self.open(), (self.dal, 1))
        beside = self.beside(order)
        self.assertEqual(self.beside(beside)["place"], order["place"])
        self.assertEqual(Order.objects.filter(split_from_id=order["id"]).count(), 2)
        other = self.client_for("waiter2")
        self.assertEqual(self.call(other, "post", f"orders/{order['id']}/beside", {"key": str(uuid.uuid4())}).status_code, 404)
        takeaway = self.ok(self.waiter, "post", "orders", {"key": str(uuid.uuid4()), "kind": "takeaway"})
        self.no("no_table_needed", self.waiter, "post", f"orders/{takeaway['id']}/beside", {"key": str(uuid.uuid4())})


class ListsAndApprovals(MoneyTestCase):
    def test_orders_and_bills_by_kind(self):
        here = self.issue(self.draft((self.dal, 1)))
        away = self.ok(self.waiter, "post", "orders", {"key": str(uuid.uuid4()), "kind": "takeaway"})
        self.send(away, (self.roti, 1))
        gone = self.issue(self.ok(self.cashier, "post", f"orders/{away['id']}/bill"))
        web = Order.objects.create(key=uuid.uuid4(), kind="takeaway", source="website", day=self.day())
        for of, orders, bills in (
            ("dine_in", [here["order"]["id"]], [here["id"]]),
            ("takeaway", [web.id, away["id"]], [gone["id"]]),
            ("online", [web.id], []),
            ("staff", [away["id"], here["order"]["id"]], [gone["id"], here["id"]]),
        ):
            with self.subTest(of=of):
                self.assertEqual([o["id"] for o in self.ok(self.manager, "get", f"orders?of={of}")["orders"]], orders)
                self.assertEqual([b["id"] for b in self.ok(self.cashier, "get", f"bills?of={of}")["bills"]], bills)

    def test_an_approver_without_a_pin_types_the_password(self):
        bill, manager = self.draft(), self.staff[Role.MANAGER]
        body = {"percent": 40, "reason": "Regular guest", "approver_id": manager.id}
        self.assertIn((manager.id, False), [(a["id"], a["has_pin"]) for a in self.ok(self.cashier, "get", "approvers")["approvers"]])
        self.no("wrong_pin", self.cashier, "post", f"bills/{bill['id']}/discounts", {**body, "pin": "not the password"})
        self.assertEqual(self.ok(self.cashier, "post", f"bills/{bill['id']}/discounts", {**body, "pin": "Tamarind-river-41"})["asked"]["status"], "approved")
        # With a PIN, the password stays away from other people's screens.
        self.pin(self.manager)
        again = self.draft(table=Table.objects.create(name="4", seats=2))
        self.no("wrong_pin", self.cashier, "post", f"bills/{again['id']}/discounts", {**body, "pin": "Tamarind-river-41"})
        # A password somebody else handed out approves nothing.
        Staff.objects.filter(pk=manager.id).update(pin="", must_change_password=True)
        self.no("wrong_pin", self.cashier, "post", f"bills/{again['id']}/discounts", {**body, "pin": "Tamarind-river-41"})
        self.assertNotIn(manager.id, [a["id"] for a in self.ok(self.cashier, "get", "approvers")["approvers"]])

    def test_money_owed_shows_what_was_paid_already(self):
        bill = self.draft((self.dal, 1))
        self.ok(self.cashier, "put", f"bills/{bill['id']}", {"customer_name": "Nila", "customer_phone": ""})
        bill = self.issue(bill)
        self.pay(bill, amount=5000)
        payment, one = Payment.objects.get(), self.ok(self.cashier, "get", "owed?state=part_paid")["people"][0]["bills"][0]
        self.assertEqual([(p["id"], p["method"], p["amount"]) for p in one["payments"]], [(payment.id, "upi", 5000)])

    def test_the_kitchen_in_numbers_for_who_takes_orders(self):
        self.send(self.open(), (self.dal, 2))
        self.assertEqual(self.ok(self.waiter, "get", "kitchen/now"), {"new": 1, "accepted": 0, "cooking": 0, "ready": 0, "late": 0, "plates": 2})

    def test_late_tickets_stand_on_the_kitchens_page(self):
        order = self.send(self.open(), (self.dal, 2))
        self.assertEqual(self.ok(self.chef, "get", "kitchen/home")["late"], [])
        Ticket.objects.update(sent_at=timezone.now() - timedelta(hours=1))
        late = self.ok(self.chef, "get", "kitchen/home")["late"]
        self.assertEqual([(t["number"], t["place"], t["dishes"]) for t in late], [(1, order["place"], ["2 × Dal"])])
