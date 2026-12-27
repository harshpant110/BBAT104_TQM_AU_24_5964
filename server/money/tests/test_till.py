"""Tills, closing the day and the reports."""

import uuid
from datetime import timedelta

from django.db import DatabaseError, transaction

from books.models import Expense
from money.models import Approval, Bill, CashMove, DayClose, Payment, Shift, TillCount
from money.reports import figures
from people.models import AuditEntry
from people.permissions import Role
from people.tests.helpers import make_staff
from restaurant.models import Restaurant
from service.models import Order, Ticket

from .base import MoneyTestCase, RaceCase


class TillTests(MoneyTestCase):
    def open_till(self, cash=100000, client=None):
        return self.ok(client or self.cashier, "post", "till/open", {"opening_cash": cash})

    def cash(self, amount, is_out, **more):
        return {"key": str(uuid.uuid4()), "is_out": is_out, "amount": amount, "reason": "Vegetables", **more}

    def test_expected_cash(self):
        Restaurant.objects.update(refund_limit=1000000)
        self.open_till()
        self.assertEqual(self.open_till(5)["opening_cash"], 100000)  # a second tap changes nothing
        bill = self.issue(self.draft())
        bill = self.pay(bill, method="cash", tip=500, tendered=22000)
        self.pay(self.issue(self.draft(table=self.t1)), method="upi")
        self.ok(self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(1000, "cash"))
        self.assertIsNone(self.ok(self.cashier, "post", "till/cash", self.cash(2000, False))["asked"])
        out = self.cash(3000, True)
        asked = self.ok(self.cashier, "post", "till/cash", out)["asked"]
        self.assertEqual(self.ok(self.cashier, "get", "till")["shift"]["expected_cash"], 100000 + 21000 + 500 - 1000 + 2000)
        self.no("request_waiting", self.cashier, "post", "till/count", {"counted": 1})
        self.ok(self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        self.ok(self.cashier, "post", "till/cash", out)  # a late retry
        self.assertEqual(CashMove.objects.count(), 2)
        shift = self.ok(self.cashier, "get", "till")["shift"]
        self.assertEqual(shift["expected_cash"], 100000 + 21000 + 500 - 1000 + 2000 - 3000)
        self.assertEqual({m: v["taken"] for m, v in shift["by_method"].items()}, {"cash": 21000, "upi": 21000, "card": 0, "bank": 0, "wallet": 0, "other": 0})
        self.no("not_enough_cash", self.cashier, "post", "till/cash", self.cash(10000000, True))

    def test_counting_reviewing_and_counting_again(self):
        self.open_till()
        shift = self.ok(self.cashier, "post", "till/count", {"counted": 99000, "note": "Short"})
        count = shift["counts"][0]
        self.assertEqual((shift["status"], count["difference"]), ("counted", -1000))
        self.no("no_till", self.cashier, "post", "till/count", {"counted": 100000})  # counts are never edited
        with self.assertRaises(DatabaseError), transaction.atomic():
            TillCount.objects.update(counted=100000)
        bill = self.issue(self.draft())
        self.no("no_till", self.cashier, "post", f"bills/{bill['id']}/payments",
                {"key": str(uuid.uuid4()), "method": "cash", "amount": 100})  # fmt: skip
        path = f"tills/counts/{count['id']}/decide"
        self.no("not_allowed", self.cashier, "post", path, {"approve": True})
        self.no("no_reason", self.manager, "post", path, {"approve": True})  # a difference needs a note
        self.ok(self.manager, "post", path, {"approve": False, "note": "Count the drawer again"})
        self.assertIn("Count the drawer again", str(self.ok(self.cashier, "get", "alerts")))
        shift = self.ok(self.cashier, "post", "till/count", {"counted": 100000})
        self.ok(self.manager, "post", f"tills/counts/{shift['counts'][1]['id']}/decide", {"approve": True})
        self.no("already_decided", self.manager, "post", path, {"approve": True})
        state = self.ok(self.cashier, "get", "till")
        self.assertEqual((state["shift"], state["earlier"][0]["difference"]), (None, 0))
        self.assertTrue(self.cashier.get(f"/api/tills/{shift['id']}/report.pdf").content.startswith(b"%PDF"))
        make_staff(Role.CASHIER, "cashier2")
        self.assertEqual(self.client_for("cashier2").get(f"/api/tills/{shift['id']}/report.pdf").status_code, 404)

    def test_the_next_till_opens_while_a_count_waits(self):
        self.open_till()
        first = self.ok(self.cashier, "post", "till/count", {"counted": 99000})
        self.assertEqual(self.ok(self.cashier, "get", "till")["shift"]["status"], "counted")
        second = self.open_till(50000)
        self.assertNotEqual(first["id"], second["id"])
        self.pay(self.issue(self.draft()), method="cash", tendered=21000)
        self.ok(self.manager, "post", f"tills/counts/{first['counts'][0]['id']}/decide", {"approve": False, "note": "Count it again"})
        # The open one is counted first, then the one that came back.
        mine = self.ok(self.cashier, "get", "till")["shift"]
        self.assertEqual((mine["id"], mine["expected_cash"]), (second["id"], 71000))
        self.ok(self.cashier, "post", "till/count", {"counted": 71000})
        self.assertEqual(self.ok(self.cashier, "post", "till/count", {"counted": 100000, "note": "A note was stuck"})["id"], first["id"])
        self.no("no_till", self.cashier, "post", "till/count", {"counted": 1})
        for shift in self.ok(self.manager, "get", "tills")["running"]:
            self.ok(self.manager, "post", f"tills/counts/{shift['counts'][-1]['id']}/decide", {"approve": True})
        self.assertIsNone(self.ok(self.cashier, "get", "till")["shift"])

    def test_nobody_approves_their_own_till(self):
        self.open_till(client=self.manager)
        count = self.ok(self.manager, "post", "till/count", {"counted": 100000})["counts"][0]
        self.no("own_request", self.manager, "post", f"tills/counts/{count['id']}/decide", {"approve": True})
        self.ok(self.owner, "post", f"tills/counts/{count['id']}/decide", {"approve": True})


class DayTests(MoneyTestCase):
    def close(self, counted, day=None, **more):
        return self.ok(self.manager, "post", f"cash-close/{day or self.day()}", {"counted": counted, **more})

    def test_counting_the_cash_of_a_day(self):
        day = self.day()
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 50000})
        bill = self.pay(self.issue(self.draft((self.dal, 2))), method="cash", tendered=43000, tip=1000)
        self.ok(self.manager, "post", "till/open", {"opening_cash": 5000})
        self.ok(self.manager, "post", f"bills/{bill['id']}/refunds", self.refund_body(2000, "cash"))
        spend = lambda amount, paid_from: self.ok(
            self.manager, "post", "expenses", {"key": str(uuid.uuid4()), "day": day, "category": "Milk", "amount": amount, "paid_from": paid_from}
        )  # noqa: E731
        spend(1500, "till")
        spend(700, "bank")
        gone = spend(800, "till")
        self.ok(self.manager, "post", f"expenses/{gone['id']}/void", {"reason": "Entered twice"})
        self.assertEqual(self.ok(self.owner, "get", "cash-close")["cash"], {"sales": 42000 + 1000 - 2000, "expenses": 1500})
        for client in (self.cashier, self.waiter):
            self.no("not_allowed", client, "get", "cash-close")
            self.no("not_allowed", client, "post", f"cash-close/{day}", {"counted": 0})
        self.no("not_yet", self.manager, "post", f"cash-close/{Restaurant.current().day_of() + timedelta(days=1)}", {"counted": 0})
        self.assertEqual(self.close(94000, opening_cash=55000)["closed"], [{"day": day, "expected": 94500, "counted": 94000}])
        self.no("day_closed", self.owner, "post", f"cash-close/{day}", {"counted": 0})
        with self.assertRaises(DatabaseError), transaction.atomic():
            DayClose.objects.update(counted=94500)
        # The count includes the expenses of the tills. Everything else goes on.
        self.no("day_closed", self.manager, "post", "expenses", {"key": str(uuid.uuid4()), "day": day, "category": "Milk", "amount": 100, "paid_from": "till"})
        self.no("day_closed", self.manager, "post", f"expenses/{Expense.objects.get(amount=1500).id}/void", {"reason": "Not ours"})
        spend(900, "bank")
        self.pay(self.issue(self.draft(table=self.t1)))

    def test_a_request_to_reopen_from_before_can_still_be_answered(self):
        self.close(0)
        asked = Approval.objects.create(
            kind="reopen_day", summary="Reopen", reason="Forgot a refund", details={"day": self.day()}, needs_owner=True, asked_by=self.staff[Role.MANAGER]
        )
        self.ok(self.owner, "post", f"approvals/{asked.id}/decide", {"approve": True})
        self.assertEqual(len(self.close(100)["closed"]), 1)

    def test_work_after_midnight_belongs_to_the_evening_before(self):
        from datetime import date, datetime
        from zoneinfo import ZoneInfo

        india = ZoneInfo("Asia/Kolkata")
        restaurant = Restaurant.current()
        self.assertEqual(restaurant.day_of(datetime(2026, 12, 24, 1, 30, tzinfo=india)), date(2026, 12, 23))
        self.assertEqual(restaurant.day_of(datetime(2026, 12, 24, 4, 0, tzinfo=india)), date(2026, 12, 24))


class ReportTests(MoneyTestCase):
    def test_every_screen_shows_the_same_revenue(self):
        Restaurant.objects.update(refund_limit=1000000)
        bill = self.draft((self.dal, 2))
        self.ok(self.cashier, "post", f"bills/{bill['id']}/discounts", {"percent": 10, "reason": "Birthday"})
        bill = self.pay(self.issue(self.ok(self.cashier, "get", f"bills/{bill['id']}")))  # 360 + 18 GST
        self.ok(self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(6300))  # 60 + 3 GST
        self.issue(self.draft(table=self.t1))  # 200 + 10 GST, not paid
        gone = self.issue(self.draft((self.roti, 1), table=self.t1_free()))
        self.ok(self.manager, "post", f"approvals/{self.ok(self.cashier, 'post', f'bills/{gone["id"]}/cancel', {'reason': 'Test'})['asked']['id']}/decide",
                {"approve": True})  # fmt: skip

        today = Restaurant.current().day_of()
        found = figures(today, today)
        self.assertEqual((found["revenue"], found["gst"]), (36000 - 6000 + 20000, 1800 - 300 + 1000))
        self.assertEqual((found["collected"], found["outstanding"], found["bills"]), (37800 - 6300, 21000, 2))
        self.assertEqual(found["cancelled_bills"], {"count": 1, "amount": gone["figures"]["total"]})
        self.assertEqual(self.ok(self.owner, "get", "workspace")["sales"]["revenue"]["today"], 31500)  # only settled bills, with GST
        self.assertEqual(self.ok(self.owner, "get", "reports/summary/overview")["cards"][0]["value"], 31500)
        view = lambda code: self.ok(self.owner, "get", f"reports/view/{code}")  # noqa: E731
        self.assertEqual((view("days")["foot"][2], view("bills")["foot"][10:12]), (37800, [37800, 6300]))
        self.assertEqual(view("discounts")["rows"][0][2:6], [4000, "", "", "Birthday"])
        self.assertEqual(view("gst")["rows"], [["GST 5%", "5.00", 1, 30000, 750, 750, 0, 1500, 31500]])
        self.assertEqual(view("unpaid")["foot"][5:], [24200, 0, 24200])  # the bill that is open, and the order whose bill was voided
        year = (today - timedelta(days=365)).isoformat()
        self.no("bad_dates", self.owner, "get", "reports/view/days", {"since": today.isoformat(), "until": year})

    def t1_free(self):
        from service.models import Table

        return Table.objects.create(name="9", seats=2)


class AtTheSameTime(RaceCase):
    """Real threads against the real database: two people, or two taps, at the same moment."""

    def test_at_the_same_time(self):
        h = self.helper
        post = lambda path, body, who=Role.CASHIER: lambda: h.call(h.client_for(who), "post", path, body)  # noqa: E731
        key = lambda: str(uuid.uuid4())  # noqa: E731

        with self.subTest("two waiters open one table"):
            make_staff(Role.WAITER, "waiter3")
            body = lambda: {"key": key(), "kind": "dine_in", "table_id": h.t3.id}  # noqa: E731
            codes = self.together(*[post("orders", body(), who) for who in ("waiter", "waiter2", "waiter3")])
            self.assertEqual(codes, [200, 409, 409])
            Order.objects.update(status="cancelled")

        with self.subTest("a double tap sends one ticket"):
            order, ticket = h.open(), key()
            send = {"key": ticket, "items": h.items((h.dal, 1))}
            self.assertEqual(self.together(*[post(f"orders/{order['id']}/send", send, "waiter")] * 4), [200] * 4)
            self.assertEqual(Ticket.objects.count(), 1)

        with self.subTest("ten tables send at once and tickets are numbered without gaps"):
            from service.models import Table

            orders = [h.open(client=h.manager, table=Table.objects.create(name=f"X{n}", seats=2)) for n in range(10)]
            sends = [post(f"orders/{o['id']}/send", {"key": key(), "items": h.items((h.dal, 1), (h.roti, 1))}, "manager") for o in orders]
            self.assertEqual(self.together(*sends), [200] * 10)
            self.assertEqual(sorted(Ticket.objects.values_list("number", flat=True)), list(range(1, 12)))

        with self.subTest("two cashiers take one bill"):
            make_staff(Role.CASHIER, "cashier2")
            self.together(*[post(f"orders/{order['id']}/bill", {}, who) for who in ("cashier", "cashier2")])
            self.assertEqual(Bill.objects.count(), 1)
            Bill.objects.update(cashier=MoneyTestCase.staff[Role.CASHIER])

        with self.subTest("ten bills at once have consecutive numbers"):
            for o in orders:
                h.ok(h.cashier, "post", f"orders/{o['id']}/bill")
            issues = [post(f"bills/{b.id}/issue", {"total": 23000 if b.order_id != order["id"] else 20000}) for b in Bill.objects.all()]
            self.assertEqual(self.together(*issues), [200] * 11)
            self.assertEqual(sorted(int(n[-5:]) for n in Bill.objects.values_list("number", flat=True)), list(range(1, 12)))

        with self.subTest("a double tap pays once, and two payments never pay too much"):
            first, second = Bill.objects.order_by("id")[1:3]
            same = {"key": key(), "method": "upi", "amount": 10000}
            self.assertEqual(self.together(*[post(f"bills/{first.id}/payments", same)] * 5), [200] * 5)
            self.assertEqual(Payment.objects.count(), 1)
            pays = [post(f"bills/{second.id}/payments", {"key": key(), "method": "card", "amount": 15000}) for _ in range(4)]
            self.assertEqual(self.together(*pays), [200, 409, 409, 409])

        with self.subTest("counting a till waits for the payment in progress"):
            h.ok(h.cashier, "post", "till/open", {"opening_cash": 0})
            third = Bill.objects.order_by("id")[4]
            self.together(post(f"bills/{third.id}/payments", {"key": key(), "method": "cash", "amount": 23000}), post("till/count", {"counted": 0}))
            count = TillCount.objects.get()
            cash = sum(Payment.objects.filter(shift=Shift.objects.get()).values_list("amount", flat=True))
            self.assertEqual(count.expected, cash)  # either both saw the payment, or neither did

        self.assertFalse(AuditEntry.objects.filter(action="").exists())
