"""Deposits for bookings, the UPI code, and other prices for website takeaway."""

from datetime import timedelta
from urllib.parse import parse_qs, urlsplit

from django.db import DatabaseError, transaction
from django.utils import timezone

from books.journal import entries
from books.reports import balance
from guests import mail
from money.models import Bill, CashMove, Deposit
from money.reports import figures
from money.tests.base import RaceCase
from people.models import AuditEntry, RoleGrant
from restaurant.models import Restaurant
from restaurant.qr import qr_code
from service.models import Booking, Order, Table

from .base import GuestTestCase, key


class DepositCase(GuestTestCase):
    def setUp(self):
        super().setUp()
        self.rules(refund_limit=1_000_000, online_takeaway=False)
        code = self.book(email="asha@example.com").json()["code"]
        self.booking = Booking.objects.get(code=code)

    def ask(self, amount=50000, client=None, booking=None):
        return self.ok(client or self.manager, "put", f"bookings/{(booking or self.booking).id}/deposit", {"amount": amount})["deposit"]

    def money(self, amount, method="upi", **more):
        return {"key": key(), "method": method, "amount": amount, **more}

    def take(self, amount, method="upi", client=None, **more):
        return self.ok(client or self.cashier, "post", f"bookings/{self.booking.id}/deposit/payments", self.money(amount, method, **more))["deposit"]

    def give_back(self, amount, method="upi", client=None, **more):
        body = self.money(amount, method, reason="Guest is ill", **more)
        return self.ok(client or self.cashier, "post", f"bookings/{self.booking.id}/deposit/refunds", body)

    def seat(self, booking=None, client=None):
        """The guests come now, and eat dal for ₹210 with GST."""
        booking = booking or self.booking
        Booking.objects.filter(pk=booking.pk).update(starts_at=timezone.now())
        Table.objects.filter(pk=booking.table_id).update(waiter=self.staff["waiter"])
        order_id = self.ok(client or self.manager, "post", f"bookings/{booking.id}/status", {"status": "seated"})["order_id"]
        return self.send(self.ok(self.waiter, "get", f"orders/{order_id}"), (self.dal, 1))

    def bill(self, order):
        return self.issue(self.ok(self.cashier, "post", f"orders/{order['id']}/bill"))


class DepositTests(DepositCase):
    def test_asked_received_in_parts_and_never_more(self):
        self.assertEqual(self.ask()["state"], "asked")
        self.no("too_much", self.cashier, "post", f"bookings/{self.booking.id}/deposit/payments", self.money(50001))
        self.assertEqual(self.take(20000)["state"], "part_paid")
        self.no("already_paid", self.manager, "put", f"bookings/{self.booking.id}/deposit", {"amount": 10000})
        found = self.take(30000, "bank", reference="NEFT 88")
        self.assertEqual((found["state"], found["held"], found["due"]), ("paid", 50000, 0))
        self.no("too_much", self.cashier, "post", f"bookings/{self.booking.id}/deposit/payments", self.money(1))
        row = self.ok(self.manager, "get", f"bookings?since={self.day}")["bookings"][0]
        self.assertEqual(row["deposit"]["held"], 50000)
        self.assertEqual(AuditEntry.objects.filter(action="deposit_taken").count(), 2)

    def test_a_double_tap_counts_once(self):
        self.ask()
        body = self.money(20000)
        for _ in range(2):
            self.ok(self.cashier, "post", f"bookings/{self.booking.id}/deposit/payments", body)
        self.assertEqual(Deposit.objects.count(), 1)

    def test_cash_goes_through_the_till(self):
        self.ask()
        path = f"bookings/{self.booking.id}/deposit/payments"
        self.no("no_till", self.cashier, "post", path, self.money(20000, "cash"))
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 10000})
        self.take(20000, "cash")
        self.assertEqual(self.ok(self.cashier, "get", "till")["shift"]["expected_cash"], 30000)
        self.give_back(5000, "cash")
        self.assertEqual(self.ok(self.cashier, "get", "till")["shift"]["expected_cash"], 25000)
        self.assertEqual(CashMove.objects.count(), 2)
        self.no("too_much", self.cashier, "post", f"bookings/{self.booking.id}/deposit/refunds", self.money(15001, reason="Too much"))

    def test_it_pays_the_bill_once_and_is_never_revenue(self):
        self.ask(15000)
        self.take(15000)
        day = Restaurant.current().day_of()
        self.assertEqual((figures(day, day)["revenue"], figures(day, day)["collected"], balance(day)["owes"]["deposits"]), (0, 0, 15000))
        bill = self.bill(self.seat())
        self.assertEqual((bill["deposit"], bill["due"]), (15000, 21000))
        self.no("not_enough", self.cashier, "post", f"bills/{bill['id']}/payments", self.money(15001, "deposit"))
        bill = self.pay(bill, 15000, "deposit")
        self.assertEqual((bill["deposit"], bill["due"]), (0, 6000))
        self.no("not_enough", self.cashier, "post", f"bills/{bill['id']}/payments", self.money(100, "deposit"))
        self.no("too_much", self.cashier, "post", f"bookings/{self.booking.id}/deposit/refunds", self.money(100, reason="Again"))
        self.pay(bill, 6000)
        found, after = figures(day, day), balance(day)
        self.assertEqual((found["revenue"], found["collected"], after["has"]["money"], after["owes"]["deposits"]), (20000, 6000, 21000, 0))
        for _, what, amounts in entries(day, day):
            self.assertEqual(sum(amounts.values()), 0, what)
        self.assertEqual(sum(amounts.get("Booking deposits held", 0) for _, _, amounts in entries(day, day)), 0)
        booking = self.ok(self.manager, "get", f"bookings/{self.booking.id}/deposit")["deposit"]
        self.assertEqual((booking["state"], booking["held"]), ("used", 0))

    def test_a_refund_on_the_bill_is_held_again_and_then_given_back(self):
        self.ask(30000)
        self.take(30000)
        order = self.seat()
        bill = self.pay(self.bill(order), 21000, "deposit")
        self.assertEqual(bill["deposit"], 9000)
        after = self.ok(self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(21000, "deposit"))["bill"]
        self.assertEqual((after["refunds"][0]["method"], after["deposit"]), ("deposit", 30000))
        self.kitchen("ready")
        Order.objects.filter(pk=order["id"]).update(status="closed", closed_at=timezone.now())
        self.assertEqual(self.ok(self.manager, "get", f"bookings/{self.booking.id}")["deposit"]["held"], 30000)
        self.assertEqual(self.give_back(30000)["deposit"]["state"], "returned")

    def test_it_can_be_put_on_any_open_bill(self):
        order = self.send(self.open(table=self.t3), (self.dal, 1))
        path, body = f"bookings/{self.booking.id}/deposit/apply", {"order_id": order["id"]}
        self.no("nothing_held", self.manager, "post", path, body)
        self.ask(20000), self.take(20000)
        self.no("not_allowed", self.waiter, "post", path, body)
        self.ok(self.manager, "post", path, body), self.ok(self.manager, "post", path, body)
        bill = self.pay(self.bill(order), 20000, "deposit")
        self.assertEqual((bill["due"], self.ok(self.manager, "get", f"bookings/{self.booking.id}")["deposit"]["state"]), (1000, "used"))
        self.no("nothing_held", self.manager, "post", path, body)

    def test_it_follows_a_joined_order(self):
        self.ask(20000)
        self.take(20000)
        first, other = self.seat(), self.send(self.open(table=self.t3), (self.dal, 1))
        self.ok(self.manager, "post", f"orders/{first['id']}/join", {"to": other["id"]})
        bill = self.pay(self.bill(other), 20000, "deposit")
        self.assertEqual(bill["due"], 22000)

    def test_a_cancelled_booking_drops_what_was_asked_and_keeps_what_came(self):
        self.ask()
        self.ok(self.guest, "post", f"site/bookings/{self.booking.code}/cancel")
        self.assertIsNone(self.ok(self.manager, "get", f"bookings/{self.booking.id}/deposit")["deposit"])
        self.no("wrong_state", self.manager, "put", f"bookings/{self.booking.id}/deposit", {"amount": 100})
        self.booking = Booking.objects.get(code=self.book("21:30", guests=1).json()["code"])
        self.ask()
        self.take(20000)
        self.ok(self.manager, "post", f"bookings/{self.booking.id}/status", {"status": "cancelled"})
        found = self.ok(self.manager, "get", f"bookings/{self.booking.id}")["deposit"]
        self.assertEqual((found["held"], found["due"]), (20000, 0))
        self.no("too_much", self.cashier, "post", f"bookings/{self.booking.id}/deposit/payments", self.money(100))
        self.assertEqual(self.give_back(20000)["deposit"]["state"], "returned")

    def test_a_large_amount_back_needs_someone_else(self):
        self.rules(refund_limit=10000, owner_approves_refund=40000)
        self.ask()
        self.take(50000)
        self.give_back(10000)
        asked = self.give_back(100)
        self.assertEqual((asked["asked"]["status"], asked["deposit"]["held"], len(asked["waiting"])), ("waiting", 40000, 1))
        self.ok(self.manager, "post", f"approvals/{asked['asked']['id']}/decide", {"approve": True})
        self.assertEqual(self.ok(self.manager, "get", f"bookings/{self.booking.id}/deposit")["deposit"]["held"], 39900)
        self.assertTrue(self.give_back(39900, client=self.manager)["asked"]["needs_owner"])
        self.assertEqual(self.ok(self.manager, "get", f"bookings/{self.booking.id}/deposit")["deposit"]["held"], 39900)

    def test_two_requests_that_are_too_much_together_need_the_owner(self):
        self.rules(refund_limit=10000, owner_approves_refund=40000)
        self.ask()
        self.take(50000)
        first, second = (self.give_back(25000)["asked"] for _ in range(2))
        self.assertFalse(first["needs_owner"] or second["needs_owner"])
        self.ok(self.manager, "post", f"approvals/{first['id']}/decide", {"approve": True})
        self.no("needs_owner", self.manager, "post", f"approvals/{second['id']}/decide", {"approve": True})
        self.assertEqual(self.ok(self.manager, "get", f"bookings/{self.booking.id}/deposit")["deposit"]["held"], 25000)
        self.ok(self.owner, "post", f"approvals/{second['id']}/decide", {"approve": True})
        self.assertEqual(self.ok(self.manager, "get", f"bookings/{self.booking.id}/deposit")["deposit"]["held"], 0)

    def test_who_may_do_what(self):
        self.no("not_allowed", self.waiter, "put", f"bookings/{self.booking.id}/deposit", {"amount": 100})
        self.no("not_allowed", self.owner, "get", f"bookings/{self.booking.id}/deposit")
        self.no("not_allowed", self.waiter, "post", f"bookings/{self.booking.id}/deposit/refunds", self.money(100, reason="Give it"))

    def test_the_database_keeps_every_change(self):
        self.ask()
        self.take(20000)
        for wrong in (lambda: Deposit.objects.update(change=1), lambda: Deposit.objects.all().delete()):
            with self.assertRaises(DatabaseError), transaction.atomic():
                wrong()


class DepositRaceTests(RaceCase):
    def test_the_same_deposit_is_never_used_and_given_back(self):
        h = self.helper
        RoleGrant.objects.create(role="cashier", permission="manage_bookings")
        Restaurant.objects.update(refund_limit=1_000_000)
        booking = h.ok(
            h.manager, "post", "bookings",
            {"key": key(), "starts_at": (timezone.now() + timedelta(minutes=1)).isoformat(), "guests": 2, "name": "Asha", "phone": "98765 43210", "table_id": h.t2.id},
        )  # fmt: skip
        path = f"bookings/{booking['id']}"
        h.ok(h.manager, "put", f"{path}/deposit", {"amount": 21000})
        h.ok(h.cashier, "post", f"{path}/deposit/payments", {"key": key(), "method": "upi", "amount": 21000})
        Table.objects.update(waiter=h.staff["waiter"])
        order = h.ok(h.waiter, "get", f"orders/{h.ok(h.manager, 'post', f'{path}/status', {'status': 'seated'})['order_id']}")
        h.send(order, (h.dal, 1))
        bill = h.issue(h.ok(h.cashier, "post", f"orders/{order['id']}/bill"))
        codes = self.together(
            lambda: h.call(h.cashier, "post", f"bills/{bill['id']}/payments", {"key": key(), "method": "deposit", "amount": 21000}),
            lambda: h.call(h.manager, "post", f"{path}/deposit/refunds", {"key": key(), "method": "upi", "amount": 21000, "reason": "Changed plans"}),
        )
        self.assertEqual(codes, [200, 409])
        self.assertEqual(sum(Deposit.objects.values_list("change", flat=True)), 0)


class UpiTests(DepositCase):
    def setUp(self):
        super().setUp()
        self.rules(upi_address="lotus@okbank", upi_name="Lotus & Clay")

    def read(self, link):
        parts = urlsplit(link)
        self.assertEqual((parts.scheme, parts.netloc), ("upi", "pay"))
        return {name: value[0] for name, value in parse_qs(parts.query).items()}

    def test_the_code_holds_the_exact_amount(self):
        bill = self.issue(self.draft((self.dal, 1)))
        self.assertTrue(bill["has_upi"])
        code = self.ok(self.cashier, "get", f"bills/{bill['id']}/upi-code?amount=7005")["upi"]
        self.assertEqual(self.read(code["link"]), {"pa": "lotus@okbank", "pn": "Lotus & Clay", "am": "70.05", "cu": "INR", "tn": f"Bill {bill['number']}"})
        self.assertNotIn("+", code["link"])
        self.assertEqual(code["qr"], qr_code(code["link"]))
        self.no("check_fields", self.cashier, "get", f"bills/{bill['id']}/upi-code?amount=0")

    def test_before_a_quick_order_is_placed(self):
        code = self.ok(self.cashier, "post", "quick-orders/sum", {"items": [{"dish_id": self.dal.id, "quantity": 1}]})["upi"]
        self.assertEqual(self.read(code["link"])["am"], "210.00")

    def test_on_the_bill_of_the_guest_until_it_is_paid(self):
        bill = self.issue(self.draft((self.dal, 1)))
        token = self.ok(self.cashier, "get", f"bills/{bill['id']}/guest-link")["link"].split("/bill/")[1]
        self.assertEqual(self.ok(self.guest, "get", f"site/bills/{token}")["upi"]["amount"], 21000)
        plain = self.cashier.get(f"/api/bills/{bill['id']}/invoice.pdf").content
        self.pay(bill)
        self.assertIsNone(self.ok(self.guest, "get", f"site/bills/{token}")["upi"])
        self.assertLess(len(self.cashier.get(f"/api/bills/{bill['id']}/invoice.pdf").content), len(plain))

    def test_with_a_provider_the_guest_pays_there(self):
        self.rules(payment_provider="practice")
        bill = self.issue(self.draft((self.dal, 1)))
        token = self.ok(self.cashier, "get", f"bills/{bill['id']}/guest-link")["link"].split("/bill/")[1]
        with self.settings(PRACTICE_PAYMENTS=True):
            found = self.ok(self.guest, "get", f"site/bills/{token}")
            self.assertEqual((found["can_pay"], found["upi"]), (True, None))
            Order.objects.update(status="closed")  # they pay later, and the provider only takes money for an open order
            found = self.ok(self.guest, "get", f"site/bills/{token}")
        self.assertEqual((found["can_pay"], self.read(found["upi"]["link"])["am"]), (False, "210.00"))

    def test_a_guest_reads_what_is_asked_for_the_booking(self):
        self.ask(50000)
        found = self.ok(self.guest, "get", f"site/bookings/{self.booking.code}")["deposit"]
        self.assertEqual((found["asked"], found["due"], self.read(found["upi"]["link"])["am"]), (50000, 50000, "500.00"))
        self.assertIn("We ask for a deposit of ₹500", mail.booking_text(Booking.objects.get(pk=self.booking.pk), Restaurant.current(), ""))
        self.take(50000)
        found = self.ok(self.guest, "get", f"site/bookings/{self.booking.code}")["deposit"]
        self.assertEqual((found["held"], found["due"], found["upi"]), (50000, 0, None))

    def test_only_a_real_address_can_be_saved(self):
        rules = self.ok(self.owner, "get", "money-rules")["rules"]
        self.no("check_fields", self.owner, "put", "money-rules", {**rules, "upi_address": "lotus"})
        self.no("check_fields", self.owner, "put", "money-rules", {**rules, "upi_address": "lotus@ok&am=1"})
        saved = self.ok(self.owner, "put", "money-rules", {**rules, "upi_address": "9876543210@ybl"})["rules"]
        self.assertEqual(saved["upi_address"], "9876543210@ybl")
        self.rules(upi_address="")
        bill = self.issue(self.draft((self.dal, 1)))
        self.assertFalse(bill["has_upi"])
        self.assertIsNone(self.ok(self.cashier, "get", f"bills/{bill['id']}/upi-code?amount=100")["upi"])


class OnlinePriceTests(GuestTestCase):
    def dish(self, at_table=False):
        menu = self.ok(self.guest, "get", f"site/menu{'?at_table=1' if at_table else ''}")
        return next(d for c in menu["categories"] for d in c["dishes"] if d["id"] == self.dal.id)

    def change(self, percent="0", amount=0):
        rules = self.ok(self.owner, "get", "money-rules")["rules"]
        return self.call(self.owner, "put", "money-rules", {**rules, "online_price_percent": percent, "online_price_amount": amount})

    def test_takeaway_costs_more_and_nothing_else_does(self):
        self.assertEqual(self.change(percent="12.5").status_code, 200)
        self.assertEqual((self.dish()["price"], self.dish(at_table=True)["price"]), (22500, 20000))
        order = self.takeaway().json()
        line = Order.objects.get(pk=order["id"]).lines.get()
        self.assertEqual((line.unit_price, order["sums"]["total"]), (22500, 23600))
        table = self.at_table()
        self.more(table, (self.dal, 1))
        self.assertEqual(Order.objects.get(pk=table["id"]).lines.get().unit_price, 20000)
        self.assertEqual(self.send(self.open(table=self.t3), (self.dal, 1))["total"], 21000)  # with 5% GST

    def test_an_amount_for_each_dish_never_goes_below_nothing(self):
        self.assertEqual(self.change(amount=-3000).status_code, 200)
        self.assertEqual(self.dish()["price"], 17000)
        self.change(amount=-100_000)
        self.assertEqual(self.dish()["price"], 0)
        self.assertEqual(self.change(percent="5", amount=100).status_code, 422)
        self.assertEqual(self.change(percent="-95").status_code, 422)
        self.assertEqual(Bill.objects.count(), 0)
