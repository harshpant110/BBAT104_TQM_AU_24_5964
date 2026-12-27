"""Takeaway from the website and online payment (CUS-025 to CUS-039, CSH-032, OWN-005)."""

import hashlib
import hmac
import json
from datetime import timedelta
from unittest import mock

from django.test import Client, override_settings
from django.utils import timezone

from money import online
from money.models import Bill, OnlinePayment, OnlineRefund, Payment, ProviderKeys, Refund
from money.providers import PROVIDERS, Page, Provider, Razorpay, Refused, Report, Unclear
from money.reports import figures
from money.tests.base import RaceCase
from people.models import AuditEntry
from restaurant.models import Restaurant
from service.models import Order, Table, Ticket

from .base import ALWAYS, GuestTestCase, key


class Bank(Provider):
    """Stands in for a provider. A test says what it answers."""

    name, label, fields = "bank", "Test Bank", {"secret": "Secret"}

    def __init__(self, keys, is_live):
        super().__init__(keys, is_live)

    @classmethod
    def reset(cls):
        cls.pages, cls.closed, cls.refunds, cls.refund_answer, cls.silent = {}, [], {}, "done", False

    def check(self):
        if self.keys["secret"] == "wrong":
            raise Refused("Unknown key")

    def open_page(self, *, key, amount, what, method, back_to, phone):
        self.pages[f"page-{key}"] = Report("open")
        return Page(f"page-{key}", f"https://bank.example/{key}")

    def look(self, page):
        if self.silent:
            raise Unclear("Nothing.")
        return self.pages[page]

    def close(self, page):
        if self.pages[page].state == "paid":
            raise Refused("Already paid")
        self.closed.append(page)

    def refund(self, paid_ref, amount, key):
        if isinstance(self.refund_answer, Exception):
            raise self.refund_answer
        self.refunds[key] = amount
        return f"back-{key}", self.refund_answer

    def look_refund(self, paid_ref, ref):
        return self.refund_answer

    def page_in_message(self, headers, body):
        if headers.get("X-Signature") != "right":
            raise Refused("Wrong signature")
        return body.decode()


@override_settings(PRACTICE_PAYMENTS=True)
class PayingCase(GuestTestCase):
    def setUp(self):
        super().setUp()
        Bank.reset()
        patch = mock.patch.dict(PROVIDERS, {"bank": Bank})
        patch.start()
        self.addCleanup(patch.stop)

    def connect(self):
        online.save_keys("bank", False, {"secret": "s3cret-key"})
        self.rules(payment_provider="bank", payments_are_live=False)
        self.sign_up(self.guest)

    def sign_up(self, client, phone="9876543210"):
        """Whoever pays a takeaway order online has an account."""
        body = {"name": "Asha", "phone": phone, "password": "a long evening", "agree": True}
        return self.ok(client, "post", "site/account", body)

    def start(self, order, method="upi", client=None):
        return self.ok(client or self.guest, "post", f"site/orders/{order['id']}/pay", {"method": method})

    def arrives(self, amount=None, currency="INR", page=None):
        """The guest pays, and the provider knows it."""
        page = page or OnlinePayment.objects.first()
        Bank.pages[page.page_ref] = Report("paid", f"txn-{page.id}", page.amount if amount is None else amount, currency)
        return online.settle(page.id)

    def mine(self, order):
        return self.ok(self.guest, "get", f"site/orders/{order['id']}")

    def the_clock(self, minutes=0):
        with mock.patch("django.utils.timezone.now", return_value=timezone.now() + timedelta(minutes=minutes)):
            return online.keep_up()


class TakeawayTests(PayingCase):
    def test_the_opening_hours_alone_do_not_stop_takeaway(self):
        Restaurant.objects.update(
            opening_hours=[[]] * 7, site_address={"line1": "12 Lake Road", "postal_code": "411001", "city": "Pune", "region": "Maharashtra"}
        )
        site = self.ok(self.guest, "get", "site")
        self.assertEqual((site["takeaway"], site["address_lines"]), ("open", ["12 Lake Road", "411001 Pune, Maharashtra"]))
        self.assertEqual(self.takeaway().status_code, 200)

    def test_without_online_payment_guests_pay_at_pickup(self):
        order = self.takeaway((self.dal, 1), note="Ring the bell").json()
        self.assertEqual((order["stage"], order["due"], order["can"]["pay"], order["can"]["cancel"]), ("received", 21000, False, True))
        ticket = self.ok(self.chef, "get", "kitchen")["tickets"][0]
        self.assertEqual((ticket["place"], ticket["note"]), (f"Takeaway {order['number']}", "Ring the bell"))
        self.assertEqual((ticket["guest"], ticket["is_online"]), ("Asha", True))
        for step, stage in (("accepted", "accepted"), ("cooking", "cooking"), ("ready", "ready")):
            self.kitchen(step)
            self.assertEqual(self.mine(order)["stage"], stage)
        self.no("too_late", self.guest, "post", f"site/orders/{order['id']}/cancel")
        self.pay(self.issue(self.ok(self.cashier, "post", f"orders/{order['id']}/bill")), method="upi")
        self.ok(self.cashier, "post", f"orders/{order['id']}/serve")  # nobody's order: whoever is at the counter hands it over
        self.assertEqual(self.mine(order)["stage"], "collected")

    def test_the_guest_can_cancel_until_the_kitchen_accepts(self):
        order = self.takeaway().json()
        self.assertEqual(self.ok(self.guest, "post", f"site/orders/{order['id']}/cancel", {"reason": "Wrong day"})["stage"], "cancelled")
        self.assertEqual(self.ok(self.chef, "get", "kitchen")["tickets"], [])
        self.assertEqual(Order.objects.get().ended, "guest")
        self.assertEqual(AuditEntry.objects.get(action="order_cancelled").actor_name, "Guest")

    def test_staff_accept_first_when_the_owner_wants_that(self):
        self.rules(takeaway_waits=True)
        order = self.takeaway().json()
        self.assertEqual(order["stage"], "waiting")
        row = self.ok(self.cashier, "get", "guest-orders")["orders"][0]
        self.assertEqual((row["waits_for"], row["guest_phone"]), ("staff", "+919876543210"))
        self.no("not_your_order", self.waiter, "post", f"tickets/{row['ticket_id']}/answer", {"accept": True})
        self.ok(self.cashier, "post", f"tickets/{row['ticket_id']}/answer", {"accept": True})
        self.assertEqual(self.mine(order)["stage"], "received")
        other = self.takeaway().json()
        row = self.ok(self.cashier, "get", "guest-orders")["orders"][0]
        self.ok(self.cashier, "post", f"tickets/{row['ticket_id']}/answer", {"accept": False, "reason": "No dal left"})
        self.assertEqual((self.mine(other)["stage"], self.mine(other)["reason"]), ("declined", "No dal left"))

    def test_refused_orders(self):
        self.assertEqual(self.takeaway(total=1).json()["code"], "total_changed")
        self.assertEqual(self.takeaway(phone="").json()["code"], "no_phone")
        self.rules(smallest_takeaway=30000)
        self.assertEqual(self.takeaway().json()["code"], "too_small")
        self.rules(smallest_takeaway=0, is_paused=True)
        self.assertEqual(self.takeaway().json()["code"], "paused")
        self.rules(is_paused=False, online_takeaway=False)
        self.assertEqual(self.takeaway().json()["code"], "no_takeaway")
        self.assertEqual(Order.objects.count(), 0)

    def test_a_double_tap_is_one_order_and_nobody_else_can_read_it(self):
        once = key()
        first, second = self.takeaway(key=once).json(), self.takeaway(key=once).json()
        self.assertEqual((first["id"], Order.objects.count()), (second["id"], 1))
        self.assertEqual(self.takeaway(key=once, client=Client()).json()["code"], "try_again")
        self.no("not_found", Client(), "get", f"site/orders/{first['id']}")
        self.assertEqual(self.ok(Client(), "get", "site/orders"), {"orders": [], "tapped": None})
        self.assertEqual(len(self.ok(self.guest, "get", "site/orders")["orders"]), 1)
        self.assertEqual(self.call(self.owner, "get", "guest-orders").status_code, 403)
        self.assertEqual(self.ok(self.owner, "get", f"orders/{first['id']}")["guest_name"], "")

    def test_ratings_after_the_visit(self):
        order = self.takeaway().json()
        self.no("cannot_rate", self.guest, "post", f"site/orders/{order['id']}/rate", {"stars": 5})
        self.pay(self.issue(self.ok(self.cashier, "post", f"orders/{order['id']}/bill")))
        self.kitchen("ready")
        self.ok(self.cashier, "post", f"orders/{order['id']}/serve")
        self.assertTrue(self.mine(order)["can"]["rate"])
        self.ok(self.guest, "post", f"site/orders/{order['id']}/rate", {"stars": 4, "text": "Good dal"})
        self.ok(self.guest, "post", f"site/orders/{order['id']}/rate", {"stars": 1})  # the first one counts
        for client in (self.manager, self.owner):
            found = self.ok(client, "get", "ratings")
            self.assertEqual((found["count"], found["average"], found["ratings"][0]["text"]), (1, 4.0, "Good dal"))
            self.assertEqual("Asha" in str(found), client is self.manager)  # the Owner never learns who the guests are
        today = timezone.localdate()
        self.assertEqual(self.ok(self.owner, "get", f"ratings?since={today}&until={today}")["count"], 1)
        self.assertEqual(self.ok(self.owner, "get", f"ratings?until={today - timedelta(days=1)}")["count"], 0)
        self.no("not_allowed", self.waiter, "get", "ratings")


class PaymentTests(PayingCase):
    def setUp(self):
        super().setUp()
        self.connect()

    def test_the_kitchen_starts_only_after_the_payment(self):
        order = self.takeaway().json()
        self.assertEqual((order["stage"], order["can"]["pay"]), ("to_pay", True))
        page = self.start(order)
        self.assertTrue(page["url"].startswith("https://bank.example/"))
        online.settle(OnlinePayment.objects.get().id)  # coming back without paying changes nothing
        self.assertEqual((self.mine(order)["stage"], Payment.objects.count()), ("to_pay", 0))
        self.assertEqual(self.ok(self.chef, "get", "kitchen")["tickets"], [])
        self.arrives()
        mine = self.mine(order)
        self.assertEqual((mine["stage"], mine["paid"], mine["due"], mine["is_paid"]), ("received", 21000, 0, True))
        bill = Bill.objects.get()
        self.assertEqual((bill.total, bill.issued_by, Payment.objects.get().method), (21000, None, "online"))
        self.assertEqual(len(self.ok(self.chef, "get", "kitchen")["tickets"]), 1)
        today = Restaurant.current().day_of()
        found = figures(today, today)
        self.assertEqual((found["revenue"], found["collected"]), (20000, 21000))
        self.assertEqual(self.ok(self.cashier, "get", f"bills/{bill.id}")["cashier"], None)
        self.assertEqual(self.ok(self.cashier, "get", "bills")["bills"][0]["cashier"], "Online")
        self.assertEqual([row[0] for row in self.ok(self.owner, "get", "reports/view/sellers")["rows"]], ["Guest, online"])
        for _ in range(3):
            self.arrives()  # the provider says it again and again
        self.assertEqual(Payment.objects.count(), 1)

    def test_one_open_page_and_a_change_of_mind(self):
        order = self.takeaway().json()
        first, again = self.start(order), self.start(order)
        self.assertEqual(first, again)
        self.assertNotEqual(self.start(order, "card"), first)
        self.assertEqual((len(Bank.closed), OnlinePayment.objects.filter(status="open").count()), (1, 1))
        # The first page was paid in the very moment the guest changed to card.
        upi = OnlinePayment.objects.get(status="open")
        Bank.pages[upi.page_ref] = Report("paid", "txn-9", 21000)
        self.assertEqual(self.call(self.guest, "post", f"site/orders/{order['id']}/pay", {"method": "upi"}).json()["code"], "already_paid")
        online.keep_up()
        self.the_clock(2)
        self.assertEqual((Payment.objects.count(), self.mine(order)["is_paid"]), (1, True))

    def test_money_that_does_not_fit_waits_for_staff(self):
        for amount, currency, says in ((20000, "INR", "200.00"), (21000, "USD", "USD")):
            order = self.takeaway().json()
            self.start(order)
            page = self.arrives(amount, currency)
            self.assertEqual(page.status, "odd")
            self.assertIn(says, page.problem)
            mine = self.mine(order)
            self.assertEqual((mine["payment_problem"], mine["can"]["pay"], mine["is_paid"]), (True, False, False))
        self.assertEqual((Payment.objects.count(), Bill.objects.count()), (0, 0))
        self.assertEqual([a["kind"] for a in self.ok(self.cashier, "get", "alerts")["alerts"]].count("till"), 2)
        self.the_clock(45)  # it is not cancelled for being unpaid either
        self.assertEqual(Order.objects.filter(status="open").count(), 2)
        page = OnlinePayment.objects.first()
        with self.captureOnCommitCallbacks(execute=True):
            self.ok(self.cashier, "post", f"online-payments/{page.id}/solve", {"give_back": True, "note": "Paid in dollars"})
        self.assertEqual(list(Bank.refunds.values()), [21000])
        page.refresh_from_db()
        self.assertEqual((page.status, Refund.objects.count()), ("returned", 0))
        self.no("already_decided", self.cashier, "post", f"online-payments/{page.id}/solve", {"give_back": True, "note": "Once more"})

    def test_a_payment_for_a_cancelled_order_is_not_lost(self):
        order = self.takeaway().json()
        self.start(order)
        page = OnlinePayment.objects.get()
        Order.objects.filter(pk=order["id"]).update(status="cancelled")
        self.assertEqual(self.arrives(page=page).status, "odd")

    def test_an_order_nobody_pays_for_ends_after_half_an_hour(self):
        order = self.takeaway().json()
        self.start(order)
        self.the_clock(29)
        self.assertEqual(self.mine(order)["stage"], "to_pay")
        self.the_clock(31)
        self.assertEqual((self.mine(order)["stage"], len(Bank.closed)), ("unpaid", 1))
        # If the provider is silent, nobody can know whether money arrived: the order stays.
        other = self.takeaway().json()
        self.start(other)
        with mock.patch.object(Bank, "close", side_effect=Unclear("?")):
            Bank.silent = True
            self.the_clock(40)
        self.assertEqual(Order.objects.get(pk=other["id"]).status, "open")

    def test_a_payment_is_never_lost_while_the_provider_cannot_say(self):
        """The guest paid, closing the page is refused, and no answer comes to why."""
        order = self.takeaway().json()
        self.start(order)
        page = OnlinePayment.objects.get()
        Bank.pages[page.page_ref], Bank.silent = Report("paid", "txn-3", page.amount), True
        self.no("provider_silent", self.guest, "post", f"site/orders/{order['id']}/cancel")
        self.the_clock(25)  # the page has ended by itself, and nobody knows how
        self.the_clock(40)
        self.assertEqual((OnlinePayment.objects.get().status, Order.objects.get().status), ("open", "open"))
        Bank.silent = False
        self.the_clock(41)
        self.assertEqual((OnlinePayment.objects.get().status, Order.objects.get().is_paid), ("paid", True))

    def test_after_the_page_has_ended_the_cashier_goes_on_without_the_provider(self):
        order = self.at_table()
        self.more(order, (self.dal, 2))
        self.start(order)
        bill, Bank.silent = Bill.objects.get(), True
        body = {"key": key(), "method": "card", "amount": bill.total}
        with mock.patch.object(Bank, "close", side_effect=Refused("Unknown key")):
            self.no("provider_silent", self.cashier, "post", f"bills/{bill.id}/payments", body)
            OnlinePayment.objects.update(ends_at=timezone.now() - timedelta(minutes=5))
            self.ok(self.cashier, "post", f"bills/{bill.id}/payments", body)
        # It turns out that the guest had paid as well: somebody has to look at it.
        Bank.silent = False
        self.assertEqual((self.arrives().status, Payment.objects.count()), ("odd", 1))

    def test_money_for_a_page_that_was_closed_is_seen(self):
        order = self.at_table()
        self.more(order, (self.dal, 2))
        self.start(order)
        bill = Bill.objects.get()
        self.pay({"id": bill.id, "due": bill.total}, method="card")
        page = OnlinePayment.objects.get()
        self.assertEqual(page.status, "closed")
        self.assertEqual(self.arrives(page=page).status, "odd")
        self.assertIn("needs a look", str(self.ok(self.cashier, "get", "alerts")))

    def test_one_page_that_goes_wrong_does_not_stop_the_others(self):
        orders = [self.takeaway().json() for _ in range(3)]
        for order in orders:
            self.start(order)
        first, second, third = OnlinePayment.objects.order_by("-id")
        for page in (first, third):
            Bank.pages[page.page_ref] = Report("paid", f"txn-{page.id}", page.amount)
        Bank.pages.pop(second.page_ref)  # an answer nobody can read
        self.the_clock(1)
        self.assertEqual([p.status for p in OnlinePayment.objects.order_by("-id")], ["paid", "open", "paid"])
        real = online.settle
        with mock.patch.object(online, "settle", side_effect=lambda pk: 1 / 0 if pk == second.id else real(pk)), self.assertLogs("restroflow.clock", "ERROR"):
            online.OnlinePayment.objects.filter(pk=third.pk).update(status="open", payment=None, paid_ref="")
            self.the_clock(3)
        self.assertEqual(OnlinePayment.objects.get(pk=third.pk).status, "odd")

    def test_cancelling_while_the_payment_page_is_open(self):
        order = self.takeaway().json()
        self.start(order)
        self.ok(self.guest, "post", f"site/orders/{order['id']}/cancel")
        self.assertEqual((OnlinePayment.objects.get().status, len(Bank.closed)), ("closed", 1))
        order = self.takeaway().json()
        self.start(order)
        page = OnlinePayment.objects.first()
        Bank.pages[page.page_ref] = Report("paid", "txn-7", page.amount)
        self.no("already_paid", self.guest, "post", f"site/orders/{order['id']}/cancel")
        self.the_clock(1)
        self.assertEqual(Order.objects.get(pk=order["id"]).is_paid, True)

    def test_nobody_pays_for_an_order_that_staff_cancelled(self):
        first, second = self.takeaway().json(), self.takeaway().json()
        self.start(first)
        self.ok(self.manager, "post", f"orders/{first['id']}/cancel", {"reason": "They called"})
        self.assertEqual((OnlinePayment.objects.get().status, len(Bank.closed)), ("closed", 1))
        self.start(second)
        page = OnlinePayment.objects.first()
        Bank.pages[page.page_ref] = Report("paid", "txn-7", page.amount)
        self.no("already_paid", self.manager, "post", f"orders/{second['id']}/cancel", {"reason": "They called"})
        self.the_clock(1)
        self.assertEqual(Order.objects.get(pk=second["id"]).is_paid, True)

    def test_staff_can_let_the_kitchen_start_before_the_payment(self):
        order = self.takeaway().json()
        ticket = Ticket.objects.get()
        self.ok(self.manager, "post", f"tickets/{ticket.id}/answer", {"accept": True})
        self.assertEqual((self.mine(order)["stage"], self.mine(order)["can"]["pay"]), ("received", True))
        self.assertTrue(AuditEntry.objects.get(action="guest_order_accepted").details["without_payment"])

    def test_a_takeaway_order_that_is_paid_online_belongs_to_an_account(self):
        self.assertEqual(self.takeaway(client=Client()).json()["code"], "sign_in_first")
        order = self.takeaway().json()
        self.assertEqual(self.ok(self.guest, "get", "site/account")["orders"][0]["id"], order["id"])

    def test_at_the_table_the_kitchen_waits_for_a_guest_who_pays_first(self):
        order = self.at_table()
        self.assertEqual(self.more(order, (self.dal, 1), pay_now=True).json()["stage"], "to_pay")
        self.assertEqual(self.ok(self.chef, "get", "kitchen")["tickets"], [])
        self.start(order)
        self.arrives()
        self.assertEqual(len(self.ok(self.chef, "get", "kitchen")["tickets"]), 1)
        self.assertEqual((self.mine(order)["stage"], self.mine(order)["is_paid"]), ("received", True))

    def test_at_the_table_staff_look_first_and_then_the_guest_pays(self):
        self.rules(first_table_order_waits=True)
        order = self.at_table()
        self.assertEqual(self.more(order, (self.dal, 1), pay_now=True).json()["stage"], "waiting")
        self.ok(self.waiter, "post", f"tickets/{Ticket.objects.get().id}/answer", {"accept": True})
        self.assertEqual((self.mine(order)["stage"], self.ok(self.chef, "get", "kitchen")["tickets"]), ("to_pay", []))
        self.assertIsNone(Order.objects.get().payable_since)  # the clock leaves people at a table alone
        self.start(order)
        self.arrives()
        self.assertEqual((self.mine(order)["stage"], len(self.ok(self.chef, "get", "kitchen")["tickets"])), ("received", 1))

    def test_at_the_table_the_guest_may_pay_at_the_register_after_all(self):
        order = self.at_table()
        self.more(order, (self.dal, 1), pay_now=True)
        self.start(order)
        self.no("not_found", Client(), "post", f"site/orders/{order['id']}/pay-at-register")
        self.assertEqual(self.ok(self.guest, "post", f"site/orders/{order['id']}/pay-at-register")["stage"], "received")
        self.assertEqual((len(Bank.closed), len(self.ok(self.chef, "get", "kitchen")["tickets"])), (1, 1))
        self.no("nothing_held", self.guest, "post", f"site/orders/{order['id']}/pay-at-register")
        self.assertEqual(Payment.objects.count(), 0)
        self.assertEqual([(bill.status, bill.cancelled_by) for bill in Bill.objects.all()], [("cancelled", None)])
        self.assertEqual(self.more(order, (self.dal, 1)).status_code, 200)  # they go on ordering

    def test_an_unpaid_table_order_is_not_ended_by_the_clock(self):
        order = self.at_table()
        self.more(order, (self.dal, 1), pay_now=True)
        self.the_clock(120)
        self.assertEqual(self.mine(order)["stage"], "to_pay")

    def test_without_online_payment_nothing_waits_at_the_table(self):
        self.rules(payment_provider="")
        self.assertEqual(self.more(self.at_table(), (self.dal, 1), pay_now=True).json()["stage"], "received")

    def test_paying_at_the_table_closes_the_bill_first(self):
        order = self.at_table()
        self.more(order, (self.dal, 2))
        self.start(order)
        self.assertEqual(self.more(order, (self.dal, 1)).json()["code"], "already_billed")
        self.no("already_billed", self.waiter, "post", f"orders/{order['id']}/send", {"key": key(), "items": self.items((self.dal, 1))})
        self.arrives()
        self.assertTrue(self.mine(order)["is_paid"])
        self.assertEqual(Order.objects.get().status, "open")  # the food still has to come
        self.kitchen("ready")
        self.ok(self.waiter, "post", f"orders/{order['id']}/serve")
        self.assertEqual(Order.objects.get().status, "closed")

    def test_the_cashier_takes_over_when_the_guest_pays_at_the_counter(self):
        order = self.at_table()
        self.more(order, (self.dal, 2))
        self.start(order)
        bill = Bill.objects.get()
        self.pay({"id": bill.id, "due": bill.total}, method="card")
        self.assertEqual((OnlinePayment.objects.get().status, Order.objects.get().is_paid), ("closed", True))
        # And when the guest was faster than the cashier, the bill is not paid twice.
        order = self.open(table=self.t3)
        self.send(order, (self.dal, 1))
        self.assertEqual(self.join(table=self.t3, code=self.let_guests_in(self.t3)).status_code, 200)
        self.start(order)
        page = OnlinePayment.objects.first()
        Bank.pages[page.page_ref] = Report("paid", "txn-5", page.amount)
        body = {"key": key(), "method": "upi", "amount": page.amount}
        self.no("too_much", self.cashier, "post", f"bills/{Bill.objects.last().id}/payments", body)

    def test_a_cashier_shows_a_code_to_pay_any_bill(self):
        bill = self.issue(self.draft())
        token = self.ok(self.cashier, "get", f"bills/{bill['id']}/guest-link")["link"].split("/bill/")[1]
        seen = self.ok(Client(), "get", f"site/bills/{token}")
        self.assertEqual((seen["number"], seen["due"], seen["can_pay"]), (bill["number"], 21000, True))
        self.ok(Client(), "post", f"site/bills/{token}/pay", {"method": "card"})
        self.arrives()
        self.assertEqual(self.ok(Client(), "get", f"site/bills/{token}")["due"], 0)
        self.no("link_ended", Client(), "get", "site/bills/abc:def")
        self.no("link_ended", Client(), "get", f"site/bills/{token[:-2]}xx")

    def test_the_till_opens_the_page_for_the_guest(self):
        order = self.ok(self.cashier, "post", "quick-orders", {"key": key(), "kind": "takeaway", "items": [{"dish_id": self.dal.id, "quantity": 1}]})["order"]
        self.no("not_allowed", self.waiter, "post", f"orders/{order['id']}/online", {"method": "upi"})
        self.assertEqual(self.ok(self.cashier, "get", f"orders/{order['id']}/online"), {"provider": "Test Bank", "is_test": True, "page": None})
        page = self.ok(self.cashier, "post", f"orders/{order['id']}/online", {"method": "upi"})["page"]
        self.assertEqual((page["status"], page["qr"][:4]), ("open", "data"))
        self.arrives()
        self.assertEqual(self.ok(self.cashier, "get", f"orders/{order['id']}/online")["page"]["status"], "paid")
        self.assertEqual(Payment.objects.get().method, "online")

    def test_messages_from_the_provider(self):
        order = self.takeaway().json()
        self.start(order)
        page = OnlinePayment.objects.get()
        Bank.pages[page.page_ref] = Report("paid", "txn-1", page.amount)
        send = lambda signature: Client(enforce_csrf_checks=True).post(  # noqa: E731
            "/api/pay/message/bank", page.page_ref, content_type="text/plain", headers={"X-Signature": signature}
        )
        self.assertEqual((send("wrong").status_code, Payment.objects.count()), (400, 0))
        self.assertEqual((send("right").status_code, Payment.objects.count()), (200, 1))
        self.assertEqual(Client().post("/api/pay/message/nobody", "x", content_type="text/plain").status_code, 404)

    def test_refunds_go_back_the_way_they_came(self):
        self.rules(refund_limit=100000)
        order = self.takeaway().json()
        self.start(order)
        self.arrives()
        bill = Bill.objects.get()
        body = self.refund_body(5000, method="online")
        self.no("too_much", self.cashier, "post", f"bills/{bill.id}/refunds", {**body, "method": "upi"})
        Bank.refund_answer = "accepted"
        with self.captureOnCommitCallbacks(execute=True):
            self.ok(self.cashier, "post", f"bills/{bill.id}/refunds", body)
        self.assertEqual((OnlineRefund.objects.get().status, Refund.objects.get().amount), ("accepted", 5000))
        self.assertEqual(self.mine(order)["refunds"][0]["status"], "accepted")
        Bank.refund_answer = "done"
        self.the_clock(31)
        self.assertEqual((OnlineRefund.objects.get().status, Refund.objects.count()), ("done", 1))
        self.no("too_much", self.cashier, "post", f"bills/{bill.id}/refunds", self.refund_body(16001, method="online"))

    def test_a_lost_answer_to_a_refund_is_asked_again_and_counts_once(self):
        self.rules(refund_limit=100000)
        order = self.takeaway().json()
        self.start(order)
        self.arrives()
        bill = Bill.objects.get()
        Bank.refund_answer = Unclear("Timeout.")
        with self.captureOnCommitCallbacks(execute=True):
            self.ok(self.cashier, "post", f"bills/{bill.id}/refunds", self.refund_body(21000, method="online"))
        self.assertEqual((OnlineRefund.objects.get().status, Refund.objects.count()), ("asked", 0))
        # Until it is clear, the money is spoken for.
        self.no("too_much", self.cashier, "post", f"bills/{bill.id}/refunds", self.refund_body(1, method="online"))
        Bank.refund_answer = "done"
        self.the_clock(2)
        self.the_clock(4)
        self.assertEqual((len(Bank.refunds), Refund.objects.count()), (1, 1))

    def test_a_refund_that_fails_later_is_told(self):
        self.rules(refund_limit=100000)
        self.start(self.takeaway().json())
        self.arrives()
        bill, Bank.refund_answer = Bill.objects.get(), "accepted"
        with self.captureOnCommitCallbacks(execute=True):
            self.ok(self.cashier, "post", f"bills/{bill.id}/refunds", self.refund_body(1000, method="online"))
        self.assertNotIn("refused a refund", str(self.ok(self.cashier, "get", "alerts")))
        Bank.refund_answer = "failed"
        self.the_clock(31)
        self.assertIn("refused a refund", str(self.ok(self.cashier, "get", "alerts")))
        self.assertIn("another way", self.ok(self.cashier, "get", f"bills/{bill.id}")["online_refunds"][0]["problem"])

    def test_a_refused_refund_does_not_count(self):
        self.rules(refund_limit=100000)
        self.start(self.takeaway().json())
        self.arrives()
        bill = Bill.objects.get()
        Bank.refund_answer = Refused("Balance too low")
        with self.captureOnCommitCallbacks(execute=True):
            self.ok(self.cashier, "post", f"bills/{bill.id}/refunds", self.refund_body(1000, method="online"))
        self.assertEqual((OnlineRefund.objects.get().status, Refund.objects.count()), ("failed", 0))
        self.assertIn("refused a refund", str(self.ok(self.cashier, "get", "alerts")))
        self.assertEqual(self.ok(self.cashier, "get", f"bills/{bill.id}")["online_refunds"][0]["problem"], "Balance too low")
        refused = self.ok(self.owner, "get", "online-payments")["refused"][0]
        self.assertEqual((refused["problem"], refused["is_counted"]), ("Balance too low", False))
        self.no("not_allowed", self.waiter, "post", f"online-refunds/{refused['id']}/solve", {"note": "Paid in cash"})
        self.ok(self.owner, "post", f"online-refunds/{refused['id']}/solve", {"note": "Paid in cash"})
        self.no("already_decided", self.owner, "post", f"online-refunds/{refused['id']}/solve", {"note": "Paid in cash"})
        self.assertEqual(self.ok(self.owner, "get", "online-payments")["refused"], [])

    def test_the_practice_page_works_only_on_a_demo_server(self):
        self.rules(payment_provider="practice")
        order = self.takeaway().json()
        practice = self.start(order)["url"].split("/pay/")[1]
        with override_settings(PRACTICE_PAYMENTS=False):
            self.assertFalse(online.is_ready())
            self.no("not_found", self.guest, "post", f"site/practice/{practice}", {"pay": True})
            self.assertFalse(Payment.objects.exists())
        self.ok(self.guest, "post", f"site/practice/{practice}", {"pay": True})
        self.assertEqual(self.mine(order)["stage"], "received")
        second = self.start(self.takeaway().json())["url"].split("/pay/")[1]
        for pays in (False, True):  # a page that was closed stays closed
            self.ok(self.guest, "post", f"site/practice/{second}", {"pay": pays})
        self.assertEqual((OnlinePayment.objects.get(page_ref__endswith=second).status, Payment.objects.count()), ("closed", 1))


class ProviderTests(PayingCase):
    def keys(self, secret="s3cret-key", live=False):
        return {"provider": "razorpay", "is_live": live, "keys": {"key_id": "rzp_test_1", "key_secret": secret, "hook_secret": "hook"}}

    def test_the_owner_connects_a_provider(self):
        self.no("not_allowed", self.manager, "get", "payment-provider")
        self.no("no_keys", self.owner, "put", "payment-provider", {"provider": "razorpay"})
        with mock.patch.object(Razorpay, "ask", side_effect=Refused("Authentication failed")):
            self.no("keys_refused", self.owner, "put", "payment-provider/keys", self.keys())
        with mock.patch.object(Razorpay, "ask", side_effect=Unclear("?")):
            self.no("provider_silent", self.owner, "put", "payment-provider/keys", self.keys())
        self.assertFalse(ProviderKeys.objects.exists())
        with mock.patch.object(Razorpay, "ask", return_value={}):
            saved = self.ok(self.owner, "put", "payment-provider/keys", self.keys())
        self.assertNotIn("s3cret", json.dumps(saved) + ProviderKeys.objects.get().locked + str(list(AuditEntry.objects.values())))
        state = self.ok(self.owner, "put", "payment-provider", {"provider": "razorpay"})
        self.assertEqual((state["is_ready"], state["is_live"]), (True, False))
        self.no("no_keys", self.owner, "put", "payment-provider", {"provider": "razorpay", "is_live": True, "confirm": "ENABLE LIVE PAYMENTS"})

    def test_real_money_needs_a_typed_word(self):
        online.save_keys("razorpay", True, self.keys()["keys"] | {"key_id": "rzp_live_1"})
        self.no("not_confirmed", self.owner, "put", "payment-provider", {"provider": "razorpay", "is_live": True})
        live = {"provider": "razorpay", "is_live": True, "confirm": "ENABLE LIVE PAYMENTS"}
        with mock.patch.object(Razorpay, "ask", side_effect=Refused("Authentication failed")):
            self.no("keys_refused", self.owner, "put", "payment-provider", live)
        with mock.patch.object(Razorpay, "ask", return_value={}):
            self.assertTrue(self.ok(self.owner, "put", "payment-provider", live)["is_live"])

    def test_keys_can_be_changed_checked_and_removed(self):
        with mock.patch.object(Razorpay, "ask", return_value={}):
            self.ok(self.owner, "put", "payment-provider/keys", self.keys())
            self.ok(self.owner, "put", "payment-provider/keys", self.keys() | {"keys": {"key_secret": "newer"}})  # the others stay
            self.assertEqual(online.provider_for("razorpay", False).keys, self.keys("newer")["keys"])
            self.no("keys_missing", self.owner, "put", "payment-provider/keys", self.keys(live=True) | {"keys": {"key_secret": "newer"}})
            self.ok(self.owner, "post", "payment-provider/razorpay/test/check")
        with mock.patch.object(Razorpay, "ask", side_effect=Refused("Authentication failed")):
            self.no("keys_refused", self.owner, "post", "payment-provider/razorpay/test/check")
        self.no("no_keys", self.owner, "post", "payment-provider/razorpay/live/check")
        self.no("no_keys", self.owner, "delete", "payment-provider/practice/all")
        self.ok(self.owner, "put", "payment-provider", {"provider": "razorpay"})
        self.sign_up(self.guest)
        order = Order.objects.get(pk=self.takeaway().json()["id"])
        page = OnlinePayment.objects.create(
            key="k", order=order, provider="razorpay", is_live=False, method="upi", amount=100, page_ref="p", page_url="u", ends_at=timezone.now()
        )
        self.no("in_use", self.owner, "delete", "payment-provider/razorpay/test")
        OnlinePayment.objects.filter(pk=page.pk).update(status="closed")
        state = self.ok(self.owner, "delete", "payment-provider/razorpay/all")
        self.assertEqual((state["provider"], state["is_ready"], ProviderKeys.objects.count()), ("", False, 0))

    def test_other_gateways_are_only_remembered(self):
        kept = [{"name": "PayU", "url": "https://docs.payu.in"}]
        self.assertEqual(self.ok(self.owner, "put", "payment-provider/others", {"others": kept})["others"], kept)
        self.no("check_fields", self.owner, "put", "payment-provider/others", {"others": [{"name": "X", "url": "javascript:alert(1)"}]})
        self.no("no_keys", self.owner, "delete", "payment-provider/PayU/all")

    @override_settings(PRACTICE_PAYMENTS=False)
    def test_test_keys_never_count_in_a_real_restaurant(self):
        self.connect()
        self.assertFalse(online.is_ready())
        self.assertEqual(self.takeaway().json()["stage"], "received")  # pay at pickup

    def test_razorpay_signature(self):
        body = json.dumps({"payload": {"payment_link": {"entity": {"id": "plink_1"}}}}).encode()
        good = hmac.new(b"hook", body, hashlib.sha256).hexdigest()
        provider = Razorpay(self.keys()["keys"], False)
        self.assertEqual(provider.page_in_message({"X-Razorpay-Signature": good}, body), "plink_1")
        with self.assertRaises(Refused):
            provider.page_in_message({"X-Razorpay-Signature": good}, body + b" ")

    def test_a_message_that_makes_no_sense_is_refused(self):
        online.save_keys("razorpay", False, self.keys()["keys"])
        for body in (b"[]", b"{", b""):
            for signature in (hmac.new(b"hook", body, hashlib.sha256).hexdigest(), "\xe9", ""):
                answer = Client().post("/api/pay/message/razorpay", body, content_type="application/json", headers={"X-Razorpay-Signature": signature})
                self.assertEqual(answer.status_code, 400)

    def test_stripe_signature_also_while_its_secret_is_replaced(self):
        body = json.dumps({"data": {"object": {"id": "cs_1"}}}).encode()
        good = hmac.new(b"hook", b"17." + body, hashlib.sha256).hexdigest()
        provider = PROVIDERS["stripe"](self.keys()["keys"], False)
        for header in (f"t=17,v1={good}", f"t=17,v1={good},v1={'0' * 64}", f"t=17,v1={'0' * 64},v1={good},v0=x"):
            self.assertEqual(provider.page_in_message({"Stripe-Signature": header}, body), "cs_1")
        for header in ("", f"t=18,v1={good}", f"t=17,v0={good}"):
            with self.assertRaises(Refused):
                provider.page_in_message({"Stripe-Signature": header}, body)


@override_settings(PRACTICE_PAYMENTS=True)
class AtTheSameMoment(RaceCase):
    def test_the_last_table_and_one_payment_reported_twice(self):
        from restaurant.hours import at

        h = self.helper
        Restaurant.objects.update(opening_hours=ALWAYS, online_bookings=True, online_takeaway=True, takeaway_waits=False, payment_provider="bank")
        post = lambda path, body, client: client.post(f"/api/site/{path}", body, content_type="application/json")  # noqa: E731
        Table.objects.exclude(pk=h.t2.pk).update(hold="blocked", hold_note="Painting")
        start = at(timezone.localdate() + timedelta(days=5), "19:00").isoformat()
        body = lambda: {"key": key(), "starts_at": start, "guests": 2, "name": "Asha", "phone": "9876543210"}  # noqa: E731
        self.assertEqual(self.together(*[lambda: post("bookings", body(), Client())] * 4), [200, 409, 409, 409])

        Bank.reset()
        with mock.patch.dict(PROVIDERS, {"bank": Bank}):
            online.save_keys("bank", False, {"secret": "x"})
            guest = Client()
            post("account", {"name": "Asha", "phone": "9876543210", "password": "a long evening", "agree": True}, guest)
            basket = {"key": key(), "items": h.items((h.dal, 1)), "total": 20000, "name": "Asha", "phone": "9876543210"}
            order = post("takeaway", basket, guest).json()
            self.assertEqual(self.together(*[lambda: post(f"orders/{order['id']}/pay", {"method": "upi"}, guest)] * 3), [200, 200, 200])
            page = OnlinePayment.objects.get()
            Bank.pages[page.page_ref] = Report("paid", "txn-1", page.amount)
            OnlinePayment.objects.update(asked_at=timezone.now() - timedelta(minutes=1))
            self.assertEqual(self.together(*[lambda: guest.get(f"/api/site/orders/{order['id']}")] * 4), [200] * 4)
            self.assertEqual((Payment.objects.count(), Bill.objects.count(), Order.objects.get().is_paid), (1, 1, True))
