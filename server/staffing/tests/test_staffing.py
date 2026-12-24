"""Clocking in, planned shifts, leave, wages, and the rights of one person."""

import csv
import io
import uuid
from datetime import date, datetime, timedelta
from unittest import mock

from django.db import DatabaseError, transaction
from django.utils import timezone

from books.journal import entries
from books.reports import balance, profit
from money.models import Bill, Payment
from money.tests.base import MoneyTestCase, RaceCase
from people.models import AuditEntry, Department, PersonGrant, Staff
from people.permissions import Role
from people.tests.helpers import make_staff
from restaurant.models import Restaurant
from staffing.models import Leave, PayRun, Planned, Stint
from staffing.times import facts

JUNE = {"since": "2026-06-01", "until": "2026-06-30"}  # 30 days, so a day of 30,000 rupees a month is 1,000


def at(day, hour, minute=0):
    return timezone.make_aware(datetime(2026, 6, day, hour, minute))


class StaffingCase(MoneyTestCase):
    def setUp(self):
        super().setUp()
        self.me, self.other, self.boss = self.staff[Role.WAITER], self.staff[Role.CASHIER], self.staff[Role.MANAGER]

    def worked(self, person, day, start, end, pause=0):
        """From `start` to `end` o'clock on a day in June; 17.5 is half past five."""
        times = [at(day, int(hour), round(hour % 1 * 60)) for hour in (start, end)]
        return Stint.objects.create(person=person, day=date(2026, 6, day), started_at=times[0], ended_at=times[1], paused=pause * 60)

    def planned(self, person, day, start, end):
        return Planned.objects.create(person=person, day=date(2026, 6, day), starts_at=at(day, start), ends_at=at(day, end))

    def body(self, start, end, note="Forgot it", **more):
        return {"started_at": start.isoformat(), "ended_at": end.isoformat(), "note": note, **more}

    def later(self, **delta):
        return mock.patch("django.utils.timezone.now", return_value=timezone.now() + timedelta(**delta))


class ClockTests(StaffingCase):
    def test_in_break_and_out(self):
        self.assertIsNone(self.ok(self.waiter, "get", "my-work")["clock"])
        self.assertTrue(self.ok(self.waiter, "post", "clock/in")["clock"])
        self.no("already_in", self.waiter, "post", "clock/in")
        self.assertEqual([one["name"] for one in self.ok(self.manager, "get", "staff-now")["in"]], ["Waiter Person"])
        Stint.objects.update(started_at=timezone.now() - timedelta(hours=8))
        self.assertTrue(self.ok(self.waiter, "post", "clock/break", {"on": True})["clock"]["on_break"])
        self.ok(self.waiter, "post", "clock/break", {"on": True})  # a second tap changes nothing
        Stint.objects.update(pause_since=timezone.now() - timedelta(minutes=30))
        self.assertFalse(self.ok(self.waiter, "post", "clock/break", {"on": False})["clock"]["on_break"])
        self.ok(self.waiter, "post", "clock/out", {})
        stint = Stint.objects.get()
        self.assertAlmostEqual(stint.seconds, 7.5 * 3600, delta=5)
        self.no("not_in", self.waiter, "post", "clock/out", {})

    def test_going_home_during_a_break(self):
        self.ok(self.waiter, "post", "clock/in")
        Stint.objects.update(started_at=timezone.now() - timedelta(hours=5), pause_since=timezone.now() - timedelta(hours=1))
        self.ok(self.waiter, "post", "clock/out", {})
        self.assertAlmostEqual(Stint.objects.get().seconds, 4 * 3600, delta=5)

    def test_the_owner_has_no_clock(self):
        for path in ("clock/in", "clock/out", "my-times", "my-leave"):
            self.no("not_allowed", self.owner, "post", path)
        now = timezone.now()
        body = {"person": self.staff[Role.OWNER].id, **self.body(now - timedelta(hours=3), now - timedelta(hours=1))}
        self.no("not_found", self.manager, "post", "staff-times", body)

    def test_somebody_forgot_to_clock_out(self):
        self.ok(self.waiter, "post", "clock/in")
        start = timezone.now() - timedelta(hours=30)
        Stint.objects.update(started_at=start)
        self.assertTrue(self.ok(self.manager, "get", "staff-now")["in"][0]["too_long"])
        self.assertIn("Did you forget", " ".join(a["text"] for a in self.ok(self.waiter, "get", "alerts")["alerts"]))
        self.no("too_long", self.waiter, "post", "clock/out", {})
        self.no("wrong_time", self.waiter, "post", "clock/out", {"ended_at": (start - timedelta(hours=1)).isoformat()})
        self.no("wrong_time", self.waiter, "post", "clock/out", {"ended_at": (timezone.now() + timedelta(hours=1)).isoformat()})
        self.ok(self.waiter, "post", "clock/out", {"ended_at": (start + timedelta(hours=8)).isoformat()})
        self.assertAlmostEqual(Stint.objects.get().seconds, 8 * 3600, delta=5)
        self.assertTrue(AuditEntry.objects.filter(action="time_changed").exists())

    def test_adding_a_forgotten_time(self):
        now = timezone.now()
        two_days = now - timedelta(days=2)
        found = self.ok(self.waiter, "post", "my-times", self.body(two_days, two_days + timedelta(hours=6), pause=30))
        stint = Stint.objects.get()
        self.assertEqual((stint.seconds, stint.added_later, bool(found)), (19800, True, True))
        self.no("overlap", self.waiter, "post", "my-times", self.body(two_days + timedelta(hours=5), two_days + timedelta(hours=9)))
        self.ok(self.waiter, "post", "my-times", self.body(two_days + timedelta(hours=6), two_days + timedelta(hours=9)))  # right after it is fine
        self.no("wrong_time", self.waiter, "post", "my-times", self.body(now - timedelta(hours=1), now + timedelta(hours=1)))
        self.no("wrong_time", self.waiter, "post", "my-times", self.body(two_days - timedelta(days=3), two_days - timedelta(days=1)))
        self.no("wrong_time", self.waiter, "post", "my-times", self.body(now - timedelta(hours=1), now - timedelta(minutes=30), pause=30))
        self.no("check_fields", self.waiter, "post", "my-times", self.body(now - timedelta(hours=1), now, note=""))
        old = now - timedelta(days=20)
        self.no("too_old", self.waiter, "post", "my-times", self.body(old, old + timedelta(hours=6)))
        self.no("not_allowed", self.waiter, "post", "staff-times", {"person": self.me.id, **self.body(old, old + timedelta(hours=6))})
        self.ok(self.manager, "post", "staff-times", {"person": self.me.id, **self.body(old, old + timedelta(hours=6))})
        self.no("too_old", self.manager, "post", "staff-times", {"person": self.boss.id, **self.body(old, old + timedelta(hours=6))})
        self.assertEqual(Stint.objects.count(), 3)

    def test_a_time_added_while_clocked_in(self):
        self.ok(self.waiter, "post", "clock/in")
        now = timezone.now()
        Stint.objects.update(started_at=now - timedelta(hours=2))
        self.no("overlap", self.waiter, "post", "my-times", self.body(now - timedelta(hours=1), now - timedelta(minutes=10)))
        self.ok(self.waiter, "post", "my-times", self.body(now - timedelta(hours=5), now - timedelta(hours=3)))

    def test_the_manager_corrects(self):
        now = timezone.now()
        stint = Stint.objects.create(person=self.me, day=Restaurant.current().day_of(), started_at=now - timedelta(hours=6), ended_at=now - timedelta(hours=1))
        body = self.body(now - timedelta(hours=5), now - timedelta(hours=1), "Came later", pause=15)
        for client in (self.waiter, self.cashier, self.chef):
            self.no("not_allowed", client, "put", f"staff-times/{stint.id}", body)
        self.assertEqual(self.ok(self.manager, "put", f"staff-times/{stint.id}", body)["minutes"], 225)
        entry = AuditEntry.objects.get(action="time_changed")
        self.assertEqual((entry.subject, entry.reason, len(entry.details["time"])), ("Waiter Person", "Came later", 2))
        self.no("wrong_time", self.manager, "put", f"staff-times/{stint.id}", {**body, "ended_at": None})
        self.no("check_fields", self.manager, "put", f"staff-times/{stint.id}", {**body, "note": ""})
        own = Stint.objects.create(person=self.boss, day=stint.day, started_at=now - timedelta(hours=6), ended_at=now - timedelta(hours=1))
        self.no("own_time", self.manager, "put", f"staff-times/{own.id}", body)
        self.no("own_time", self.manager, "post", f"staff-times/{own.id}/remove", {"reason": "Not mine"})
        self.ok(self.owner, "put", f"staff-times/{own.id}", body)
        self.ok(self.manager, "post", f"staff-times/{stint.id}/remove", {"reason": "Was never here"})
        self.assertEqual(Stint.objects.count(), 1)


class PlanTests(StaffingCase):
    def shift(self, person, start, hours=8, **more):
        return {"person": person.id, "starts_at": start.isoformat(), "ends_at": (start + timedelta(hours=hours)).isoformat(), **more}

    def test_planning(self):
        start = (timezone.now() + timedelta(days=3)).replace(hour=6, minute=0, second=0, microsecond=0)
        shift = self.ok(self.manager, "post", "shifts", self.shift(self.me, start, note="Terrace"))
        self.no("overlap", self.manager, "post", "shifts", self.shift(self.me, start + timedelta(hours=7)))
        self.ok(self.manager, "post", "shifts", self.shift(self.me, start + timedelta(hours=8), 4))
        self.ok(self.manager, "post", "shifts", self.shift(self.other, start))
        self.ok(self.manager, "put", f"shifts/{shift['id']}", self.shift(self.me, start + timedelta(hours=1), 7, note="Terrace"))
        self.no("wrong_time", self.manager, "post", "shifts", self.shift(self.boss, start, 25))
        self.no("not_allowed", self.waiter, "post", "shifts", self.shift(self.me, start))
        self.no("not_found", self.manager, "post", "shifts", self.shift(self.staff[Role.OWNER], start))
        Staff.objects.filter(pk=self.boss.pk).update(is_active=True)
        Staff.objects.filter(pk=self.staff[Role.CHEF].pk).update(is_active=False)
        self.no("switched_off", self.manager, "post", "shifts", self.shift(self.staff[Role.CHEF], start))
        mine = self.ok(self.waiter, "get", "my-work")["shifts"]
        self.assertEqual(([s["note"] for s in mine], {s["person"] for s in mine}), (["Terrace", ""], {self.me.id}))
        self.ok(self.manager, "post", f"shifts/{shift['id']}/remove")
        self.assertEqual(Planned.objects.count(), 2)

    def test_leave(self):
        today = Restaurant.current().day_of()
        first, last = str(today + timedelta(days=5)), str(today + timedelta(days=7))
        ask = {"kind": "yearly", "since": first, "until": last, "reason": "A wedding"}
        leave = self.ok(self.waiter, "post", "my-leave", ask)["leave"][0]
        self.no("overlap", self.waiter, "post", "my-leave", {**ask, "since": last})
        self.no("wrong_day", self.waiter, "post", "my-leave", {**ask, "since": str(today - timedelta(days=15)), "until": str(today - timedelta(days=15))})
        self.no("wrong_day", self.waiter, "post", "my-leave", {**ask, "until": str(today)})
        self.assertIn("asks for leave", self.ok(self.manager, "get", "alerts")["alerts"][0]["text"])
        self.assertEqual(len(self.ok(self.manager, "get", "staff-times")["waiting"]), 1)
        self.no("not_allowed", self.cashier, "post", f"leave/{leave['id']}/decide", {"approve": True})
        self.no("say_why", self.manager, "post", f"leave/{leave['id']}/decide", {"approve": False})
        noon = timezone.make_aware(datetime.combine(today + timedelta(days=6), datetime.min.time())) + timedelta(hours=12)
        shift = self.ok(self.manager, "post", "shifts", self.shift(self.me, noon))
        self.no("planned", self.manager, "post", f"leave/{leave['id']}/decide", {"approve": True})
        self.ok(self.manager, "post", f"shifts/{shift['id']}/remove")
        self.ok(self.manager, "post", f"leave/{leave['id']}/decide", {"approve": True, "answer": "Enjoy it"})
        self.no("already_decided", self.manager, "post", f"leave/{leave['id']}/decide", {"approve": False, "answer": "No"})
        self.no("on_leave", self.manager, "post", "shifts", self.shift(self.me, noon))
        seen = self.ok(self.waiter, "get", "my-work")["leave"][0]
        self.assertEqual((seen["status"], seen["answer"]), ("approved", "Enjoy it"))
        self.assertIn("Enjoy it", " ".join(a["text"] for a in self.ok(self.waiter, "get", "alerts")["alerts"]))
        self.no("not_found", self.cashier, "post", f"my-leave/{leave['id']}/take-back")
        self.ok(self.waiter, "post", f"my-leave/{leave['id']}/take-back")
        self.ok(self.manager, "post", "shifts", self.shift(self.me, noon))
        self.no("too_late", self.waiter, "post", f"my-leave/{leave['id']}/take-back")

    def test_nobody_decides_about_their_own_leave(self):
        day = str(Restaurant.current().day_of() + timedelta(days=5))
        leave = self.ok(self.manager, "post", "my-leave", {"kind": "sick", "since": day, "until": day, "reason": "Doctor"})["leave"][0]
        self.no("own_request", self.manager, "post", f"leave/{leave['id']}/decide", {"approve": True})
        self.ok(self.owner, "post", f"leave/{leave['id']}/decide", {"approve": True})
        with self.assertRaises(DatabaseError), transaction.atomic():
            Leave.objects.update(decided_by=self.boss)

    def test_who_should_be_here(self):
        now = timezone.now()
        Planned.objects.create(person=self.me, day=Restaurant.current().day_of(), starts_at=now - timedelta(minutes=20), ends_at=now + timedelta(hours=5))
        self.assertEqual([one["name"] for one in self.ok(self.manager, "get", "staff-now")["missing"]], ["Waiter Person"])
        self.ok(self.waiter, "post", "clock/in")
        self.assertEqual(self.ok(self.manager, "get", "staff-now")["missing"], [])
        mine = self.ok(self.waiter, "get", "my-work")["attendance"]
        self.assertEqual((mine["planned"], mine["late"], mine["on_time"], mine["is_in"]), (1, 1, 0, True))


    def test_sick_leave_that_is_told_afterwards_is_no_missed_shift(self):
        self.planned(self.me, 5, 10, 18)
        self.planned(self.me, 8, 10, 18)
        Leave.objects.create(person=self.me, kind="sick", since=date(2026, 6, 5), until=date(2026, 6, 5), reason="Fever", status="approved")
        found = facts(date(2026, 6, 1), date(2026, 6, 30))[self.me.id]
        self.assertEqual((found.planned, found.missed), (1, [date(2026, 6, 8)]))


class WagesTests(StaffingCase):
    def agree(self, person, kind, amount, **more):
        return self.ok(self.owner, "put", f"wages/people/{person.id}", {"kind": kind, "amount": amount, **more})

    def june(self, **more):
        """The waiter gets 30,000 a month, the cashier 100 an hour."""
        self.agree(self.me, "month", 3000000, overtime_after=8, overtime_factor=2, grace_minutes=10, missed_costs=True)
        self.agree(self.other, "hour", 10000, overtime_after=9, overtime_factor=1.5)
        self.worked(self.me, 2, 10, 18)
        Leave.objects.create(person=self.me, kind="unpaid", since=date(2026, 6, 3), until=date(2026, 6, 3), reason="Private", status="approved")
        Leave.objects.create(person=self.me, kind="yearly", since=date(2026, 6, 20), until=date(2026, 6, 21), reason="Holiday", status="approved")
        self.planned(self.me, 5, 10, 18)  # nobody came
        self.planned(self.me, 8, 10, 18)
        self.worked(self.me, 8, 10.5, 18)  # half an hour late
        self.planned(self.me, 9, 10, 18)
        self.worked(self.me, 9, 10 + 5 / 60, 18)  # five minutes do not count
        self.worked(self.me, 10, 10, 20)  # two hours more than normal
        self.worked(self.other, 2, 8, 18)  # one hour more than normal
        self.worked(self.other, 3, 10, 15, pause=30)
        return self.ok(self.owner, "post", "wages/runs", {**JUNE, **more})

    def tip(self, amount, day=10):
        bill = Bill.objects.filter(status="issued").first() or Bill.objects.get(pk=self.issue(self.draft())["id"])
        Payment.objects.create(key=uuid.uuid4(), bill=bill, method="upi", amount=1, tip=amount, day=date(2026, 6, day), by=self.other)

    def lines(self, run):
        return {line["person"]: line for line in run["lines"]}

    def test_the_sums(self):
        run = self.june()
        mine, theirs = self.lines(run)[self.me.id], self.lines(run)[self.other.id]
        self.assertEqual((mine["base"], mine["unpaid"], mine["late"], mine["overtime"]), (3000000, 200000, 6250, 50000))
        self.assertEqual(mine["total"], 3000000 - 200000 - 6250 + 50000)
        facts = mine["facts"]
        self.assertEqual((facts["worked_days"], facts["unpaid_days"], facts["missed_days"], facts["late"], facts["late_minutes"], facts["leave_days"]), (4, 1, 1, 1, 30, 2))
        self.assertEqual((theirs["base"], theirs["overtime"], theirs["total"]), (135000, 15000, 150000))
        self.assertEqual((run["people"], run["total"], run["worries"]), (2, mine["total"] + 150000, []))

    def test_what_was_agreed_decides(self):
        run = self.june()
        self.agree(self.me, "month", 3000000)  # no overtime, lateness and missed shifts cost nothing
        mine = self.lines(self.ok(self.owner, "get", f"wages/runs/{run['id']}"))[self.me.id]
        self.assertEqual((mine["unpaid"], mine["late"], mine["overtime"], mine["total"]), (100000, 0, 0, 2900000))
        self.agree(self.me, "month", 3000000, since="2026-06-16")  # half the month, and the unpaid day was before
        mine = self.lines(self.ok(self.owner, "get", f"wages/runs/{run['id']}"))[self.me.id]
        self.assertEqual((mine["total"], mine["facts"]["seconds"]), (1500000, 0))
        self.agree(self.me, "month", 3000000, until="2026-05-31")
        found = self.ok(self.owner, "get", f"wages/runs/{run['id']}")
        self.assertNotIn(self.me.id, self.lines(found))
        self.assertIn("Waiter Person worked, but nothing is agreed", found["worries"][0])

    def test_a_month_in_two_halves_is_one_month(self):
        self.agree(self.me, "month", 3100001)
        halves = [self.ok(self.owner, "post", "wages/runs", {"since": a, "until": b})["total"] for a, b in (("2026-07-01", "2026-07-15"), ("2026-07-16", "2026-07-31"))]
        self.assertAlmostEqual(sum(halves), 3100001, delta=1)
        both = self.ok(self.owner, "post", "wages/runs", {"since": "2026-02-01", "until": "2026-03-31"})
        self.assertEqual(both["total"], 2 * 3100001)

    def test_tips_are_shared_to_the_last_paisa(self):
        self.tip(10001)
        run = self.june(tips="hours")
        mine, theirs = self.lines(run)[self.me.id], self.lines(run)[self.other.id]
        self.assertEqual(mine["tips"] + theirs["tips"], 10001)
        self.assertEqual(mine["tips"], round(10001 * mine["facts"]["seconds"] / (mine["facts"]["seconds"] + theirs["facts"]["seconds"])))
        run = self.ok(self.owner, "put", f"wages/runs/{run['id']}", {**JUNE, "tips": "equal"})
        self.assertEqual(sorted(line["tips"] for line in run["lines"]), [5000, 5001])
        self.agree(self.other, "hour", 10000, gets_tips=False)
        self.assertEqual(self.lines(self.ok(self.owner, "get", f"wages/runs/{run['id']}"))[self.me.id]["tips"], 10001)

    def test_correcting_a_line(self):
        run = self.june()
        path = f"wages/runs/{run['id']}/people/{self.other.id}"
        extra = lambda kind, amount, note="": {"kind": kind, "amount": amount, "note": note}  # noqa: E731
        self.no("say_why", self.owner, "put", path, {"extras": [extra("more", 5000)]})
        self.no("check_fields", self.owner, "put", path, {"extras": [extra("bonus", -5000)]})
        self.no("check_fields", self.owner, "put", path, {"extras": [extra("gift", 5000)]})
        found = self.lines(self.ok(self.owner, "put", path, {"extras": [extra("bonus", 5000, "Festival"), extra("allowance", 2000), extra("advance", 3000), extra("less", 500, "Broken cup")]}))[self.other.id]
        self.assertEqual((found["total"], found["correction"], len(found["facts"]["extras"])), (153500, 3500, 4))
        found = self.ok(self.owner, "put", path, {"extras": [extra("advance", 200000)]})
        self.assertIn("less than nothing", " ".join(found["worries"]))
        self.no("not_ready", self.owner, "post", f"wages/runs/{run['id']}/finish")
        self.assertEqual(self.lines(self.ok(self.owner, "put", path, {"extras": []}))[self.other.id]["correction"], 0)
        self.no("not_found", self.owner, "put", f"wages/runs/{run['id']}/people/{self.boss.id}", {"extras": [extra("bonus", 100)]})

    def test_from_draft_to_paid(self):
        run = self.june()
        path = f"wages/runs/{run['id']}"
        self.no("overlap", self.owner, "post", "wages/runs", {"since": "2026-06-30", "until": "2026-07-05"})
        self.no("wrong_state", self.owner, "post", f"{path}/pay", {"way": "bank", "paid_on": "2026-07-01"})
        done = self.ok(self.owner, "post", f"{path}/finish")
        self.assertEqual((done["status"], done["total"]), ("final", run["total"]))
        for method, more, body in (("put", "", JUNE), ("delete", "", None), ("put", f"/people/{self.me.id}", {"extras": []}), ("post", "/finish", None)):
            self.no("wrong_state", self.owner, method, path + more, body)
        # What the wages were worked out from cannot change any more.
        stint = Stint.objects.get(person=self.me, day=date(2026, 6, 2))
        body = self.body(at(12, 10), at(12, 12))
        self.no("wages_done", self.manager, "put", f"staff-times/{stint.id}", body)
        self.no("wages_done", self.manager, "post", f"staff-times/{stint.id}/remove", {"reason": "Wrong"})
        self.no("wages_done", self.manager, "post", "staff-times", {"person": self.me.id, **body})
        self.no("wages_done", self.manager, "post", "shifts", {"person": self.me.id, "starts_at": at(12, 10).isoformat(), "ends_at": at(12, 12).isoformat()})
        for change in (lambda: Stint.objects.filter(pk=stint.pk).update(paused=60), stint.delete, lambda: self.worked(self.me, 25, 10, 12), lambda: Planned.objects.all().delete()):
            with self.assertRaises(DatabaseError), transaction.atomic():
                change()
        # A change of what was agreed does not reach finished wages.
        self.agree(self.other, "hour", 99900)
        self.assertEqual(self.ok(self.owner, "get", path)["total"], run["total"])
        self.agree(self.other, "hour", 10000, overtime_after=9, overtime_factor=1.5)

        self.assertEqual(self.ok(self.owner, "post", f"{path}/reopen", {"reason": "Wrong hours"})["status"], "draft")
        self.ok(self.manager, "put", f"staff-times/{stint.id}", self.body(at(2, 10), at(2, 17)))
        self.ok(self.owner, "post", f"{path}/finish")
        self.no("wrong_day", self.owner, "post", f"{path}/pay", {"way": "bank", "paid_on": "2026-06-29"})
        self.no("wrong_day", self.owner, "post", f"{path}/pay", {"way": "bank", "paid_on": str(timezone.localdate() + timedelta(days=2))})
        paid = self.ok(self.owner, "post", f"{path}/pay", {"way": "bank", "paid_on": "2026-07-01", "reference": "UTR 1"})
        self.assertEqual((paid["status"], paid["way"], paid["reference"]), ("paid", "Bank transfer", "UTR 1"))
        self.no("wrong_state", self.owner, "post", f"{path}/reopen", {"reason": "Too late"})
        kept = PayRun.objects.get()
        for change in (kept.delete, lambda: PayRun.objects.update(status="draft"), lambda: kept.lines.update(total=1), lambda: kept.lines.all().delete()):
            with self.assertRaises(DatabaseError), transaction.atomic():
                change()
        actions = set(AuditEntry.objects.values_list("action", flat=True))
        self.assertLessEqual({"wages_started", "wages_finished", "wages_reopened", "wages_paid", "pay_changed"}, actions)

    def test_not_before_the_days_are_over(self):
        self.agree(self.me, "month", 3000000)
        today = Restaurant.current().day_of()
        run = self.ok(self.owner, "post", "wages/runs", {"since": str(today - timedelta(days=3)), "until": str(today)})
        self.assertEqual(run["worries"], ["These days are not over yet."])
        self.no("not_ready", self.owner, "post", f"wages/runs/{run['id']}/finish")
        run = self.ok(self.owner, "put", f"wages/runs/{run['id']}", {"since": str(today - timedelta(days=3)), "until": str(today - timedelta(days=1))})
        Stint.objects.create(person=self.me, day=today - timedelta(days=1), started_at=timezone.now() - timedelta(hours=20))
        self.no("not_ready", self.owner, "post", f"wages/runs/{run['id']}/finish")
        self.ok(self.owner, "delete", f"wages/runs/{run['id']}")
        self.no("wrong_day", self.owner, "post", "wages/runs", {"since": "2026-01-01", "until": "2026-04-01"})

    def test_only_the_owner(self):
        run = self.june()
        for client in (self.manager, self.cashier, self.waiter):
            for method, path in (("get", "wages"), ("get", f"wages/runs/{run['id']}"), ("post", f"wages/runs/{run['id']}/finish"), ("get", f"wages/runs/{run['id']}/file.csv")):
                self.no("not_allowed", client, method, path)
            self.assertEqual(self.call(client, "get", "reports/view/wages").status_code, 404 if client is self.manager else 403)
        # Nor do amounts leak through the audit log.
        self.ok(self.owner, "put", f"team/{self.boss.id}/rights", {"rights": [{"code": "view_audit_log", "gives": True}]})
        seen = self.ok(self.manager, "get", "audit")
        self.assertNotIn("pay_changed", [action["code"] for action in seen["actions"]])
        self.assertNotIn("30,000", str(seen))
        self.assertIn("30,000", str(self.ok(self.owner, "get", "audit")))
        self.assertEqual(self.ok(self.manager, "get", "audit", {"action": "pay_changed"})["entries"], [])

    def test_files(self):
        run = self.june()
        path = f"wages/runs/{run['id']}"
        self.ok(self.owner, "put", f"{path}/people/{self.other.id}", {"extras": [{"kind": "bonus", "amount": 5000, "note": "Festival & <more>"}]})
        self.assertEqual(self.call(self.owner, "get", f"{path}/payslips/{self.other.id}.pdf").status_code, 404)  # not for a draft
        self.ok(self.owner, "post", f"{path}/finish")
        rows = list(csv.DictReader(io.StringIO(self.owner.get(f"/api/{path}/file.csv").content.decode("utf-8-sig"))))
        found = {row["Person"]: row for row in rows}
        self.assertEqual((found["Cashier Person"]["To pay (₹)"], found["Waiter Person"]["Days without pay (₹)"]), ("1550.00", "-2000.00"))
        slip = self.owner.get(f"/api/{path}/payslips/{self.other.id}.pdf")
        self.assertEqual((slip.status_code, slip.content[:4]), (200, b"%PDF"))

    def test_the_books(self):
        self.tip(10000)
        run = self.june(tips="equal")
        june = (date(2026, 6, 1), date(2026, 6, 30))
        cost = run["total"] - 10000
        self.assertEqual((profit(*june)["wages"], balance(june[1])["owes"]["staff"]), (0, 0))  # a draft is no cost yet
        self.ok(self.owner, "post", f"wages/runs/{run['id']}/finish")
        found, has = profit(*june), balance(june[1])
        self.assertEqual((found["wages"], found["profit"], found["steps"][0]["wages"], found["steps"][0]["profit"]), (cost, -cost, cost, -cost))
        self.assertEqual((has["owes"]["staff"], has["has"]["money"]), (cost, 1))
        self.ok(self.owner, "post", f"wages/runs/{run['id']}/pay", {"way": "cash", "paid_on": "2026-07-01"})
        self.assertEqual(balance(june[1])["owes"]["staff"], cost)
        after = balance(date(2026, 7, 1))
        self.assertEqual((after["owes"]["staff"], after["has"]["money"]), (0, 1 - cost))
        journal = {what: amounts for _, what, amounts in entries(date(2026, 6, 1), date(2026, 7, 2))}
        name = "Wages 01 Jun 2026 to 30 Jun 2026"
        self.assertEqual(journal[name], {"Wages": cost, "Tips to hand on": 10000, "Wages to pay": -run["total"]})
        self.assertEqual(journal[f"{name} paid"], {"Wages to pay": run["total"], "Cash": -run["total"]})
        report = self.ok(self.owner, "get", "reports/view/wages", JUNE)
        self.assertEqual([figure["value"] for figure in report["figures"]], [cost, None, 10000])
        self.assertEqual([table["foot"][-1] for table in report["tables"]], [run["total"]] * 2)

    def test_attendance_and_an_hour_of_work(self):
        self.june()
        found = {row["name"]: row for row in self.ok(self.manager, "get", "staff-times", JUNE)["attendance"]}["Waiter Person"]
        wanted = {"days": 4, "planned": 3, "missed": 1, "late": 2, "late_minutes": 35, "leave": 3, "on_time": 0}
        self.assertEqual({name: found[name] for name in wanted}, wanted)
        report = self.ok(self.manager, "get", "reports/view/attendance", JUNE)["tables"][0]
        self.assertEqual({row[0]: row[3] for row in report["rows"]}["Cashier Person"], 14.5)
        self.send(self.open(), (self.dal, 2))
        self.ok(self.waiter, "post", "clock/in")
        Stint.objects.filter(ended_at=None).update(started_at=timezone.now() - timedelta(hours=4))
        mine = self.ok(self.waiter, "get", "my-work", {"since": self.day(), "until": self.day()})
        self.assertEqual((mine["figures"]["orders"], mine["figures"]["sales"], mine["figures"]["hours"], mine["figures"]["per_hour"]), (1, 40000, 4.0, 10000))
        self.assertIsNone(self.ok(self.chef, "get", "my-work")["figures"])


class RightsTests(StaffingCase):
    def rights(self, person, *rights, client=None):
        return self.ok(client or self.owner, "put", f"team/{person.id}/rights", {"rights": list(rights)})

    def test_one_person_gets_more(self):
        self.no("not_allowed", self.waiter, "get", "billing")
        self.rights(self.me, {"code": "manage_bookings", "gives": True})
        self.ok(self.waiter, "get", "bookings/free-tables", {"starts_at": (timezone.now() + timedelta(days=1)).isoformat(), "guests": 2})
        self.no("not_allowed", self.client_for(Role.KITCHEN), "get", "bookings/free-tables")
        self.rights(self.me)
        self.no("not_allowed", self.waiter, "get", "bookings/free-tables")
        self.assertIn("with: Take and change bookings", str(AuditEntry.objects.filter(action="rights_changed").first().details))

    def test_one_person_has_less(self):
        self.rights(self.other, {"code": "give_refunds", "gives": False})
        self.no("not_allowed", self.cashier, "post", "bills/1/refunds")
        shown = {right["code"]: right for right in self.ok(self.owner, "get", f"team/{self.other.id}/rights")["rights"]}
        self.assertEqual((shown["give_refunds"]["by_role"], shown["give_refunds"]["own"], shown["give_discounts"]["own"]), (True, False, None))

    def test_until_a_day(self):
        today = timezone.localdate()
        self.no("wrong_day", self.owner, "put", f"team/{self.me.id}/rights", {"rights": [{"code": "manage_bookings", "gives": True, "until": str(today - timedelta(days=1))}]})
        shown = self.rights(self.me, {"code": "manage_bookings", "gives": True, "until": str(today)})["rights"]
        self.assertEqual({right["code"]: right["until"] for right in shown}["manage_bookings"], str(today))
        self.assertIn("manage_bookings", self.ok(self.waiter, "get", "session")["me"]["permissions"])
        PersonGrant.objects.update(until=timezone.now() - timedelta(minutes=1))
        self.assertNotIn("manage_bookings", self.ok(self.waiter, "get", "session")["me"]["permissions"])
        self.assertEqual({right["code"]: right["own"] for right in self.ok(self.owner, "get", f"team/{self.me.id}/rights")["rights"]}["manage_bookings"], None)

    def test_never_for_the_owner_and_never_beyond_the_role(self):
        self.no("not_the_owner", self.owner, "put", f"team/{self.staff[Role.OWNER].id}/rights", {"rights": [{"code": "manage_team", "gives": False}]})
        for code in ("pay_wages", "edit_roles", "take_payments", "nonsense"):
            self.no("wrong_right", self.owner, "put", f"team/{self.me.id}/rights", {"rights": [{"code": code, "gives": True}]})
        self.no("not_allowed", self.manager, "put", f"team/{self.boss.id}/rights", {"rights": [{"code": "take_payments", "gives": True}]})
        PersonGrant.objects.create(person=self.me, permission="pay_wages", gives=True)  # even if it is in the database
        self.no("not_allowed", self.waiter, "get", "wages")

    def test_departments(self):
        found = self.ok(self.manager, "put", "departments", {"names": [{"name": "Floor"}, {"name": "Bar"}]})["departments"]
        bar, floor = ({d["name"]: d["id"] for d in found}[name] for name in ("Bar", "Floor"))
        member = {"full_name": "Waiter Person", "role": "waiter", "department": bar}
        self.assertEqual(self.ok(self.manager, "put", f"team/{self.me.id}", member)["department"], bar)
        self.ok(self.manager, "put", "departments", {"names": [{"id": bar, "name": "Floor"}, {"id": floor, "name": "Bar"}]})
        self.assertEqual(Staff.objects.get(pk=self.me.pk).department.name, "Floor")
        self.assertEqual({p["id"]: p["department"] for p in self.ok(self.manager, "get", "shifts")["people"]}[self.me.id], "Floor")
        self.no("same_name", self.manager, "put", "departments", {"names": [{"name": "Bar"}, {"name": "bar"}]})
        self.no("not_allowed", self.waiter, "put", "departments", {"names": []})
        self.ok(self.manager, "put", "departments", {"names": [{"id": floor, "name": "Bar"}]})
        self.assertIsNone(Staff.objects.get(pk=self.me.pk).department)
        self.assertEqual(Department.objects.count(), 1)
        self.no("not_found", self.manager, "put", f"team/{self.me.id}", member)


class StaffRaceTests(RaceCase):
    def test_two_taps_and_two_entries_at_once(self):
        h = self.helper
        self.assertEqual(self.together(*[lambda: h.call(h.waiter, "post", "clock/in")] * 2), [200, 409])
        now = timezone.now()
        body = {"started_at": (now - timedelta(days=2)).isoformat(), "ended_at": (now - timedelta(days=2, hours=-4)).isoformat(), "note": "Forgot it"}
        self.assertEqual(self.together(*[lambda: h.call(h.waiter, "post", "my-times", body)] * 3), [200, 409, 409])

    def test_wages_and_times_never_cross(self):
        h, me = self.helper, self.helper.staff[Role.WAITER]
        h.ok(h.owner, "put", f"wages/people/{me.id}", {"kind": "hour", "amount": 10000})
        day = Restaurant.current().day_of() - timedelta(days=3)
        noon = timezone.make_aware(datetime.combine(day, datetime.min.time())) + timedelta(hours=12)
        run = h.ok(h.owner, "post", "wages/runs", {"since": str(day), "until": str(day)})
        body = {"started_at": noon.isoformat(), "ended_at": (noon + timedelta(hours=5)).isoformat(), "note": "Forgot it"}
        codes = self.together(lambda: h.call(h.owner, "post", f"wages/runs/{run['id']}/finish"), lambda: h.call(h.waiter, "post", "my-times", body))
        hours = Stint.objects.count() * 5
        self.assertIn(codes, ([200, 200], [200, 409]))
        self.assertEqual(h.ok(h.owner, "get", f"wages/runs/{run['id']}")["total"], hours * 10000)

    def test_two_runs_over_the_same_days(self):
        h, body = self.helper, {"since": "2026-06-01", "until": "2026-06-30"}
        self.assertEqual(self.together(*[lambda: h.call(h.owner, "post", "wages/runs", body)] * 2), [200, 409])
        with self.assertRaises(DatabaseError):
            PayRun.objects.create(since=date(2026, 6, 30), until=date(2026, 7, 1))


class SpareTests(StaffingCase):
    def test_a_switched_off_person(self):
        gone = make_staff(Role.WAITER, "gone")
        self.ok(self.owner, "put", f"wages/people/{gone.id}", {"kind": "month", "amount": 3000000})
        Staff.objects.filter(pk=gone.pk).update(is_active=False)
        run = self.ok(self.owner, "post", "wages/runs", JUNE)
        self.assertEqual(run["lines"], [])  # nothing worked, nothing owed
        self.no("nobody", self.owner, "post", f"wages/runs/{run['id']}/finish")
        self.worked(gone, 4, 10, 18)
        run = self.ok(self.owner, "get", f"wages/runs/{run['id']}")
        self.assertIn("is switched off. Enter their last day", run["worries"][0])
        self.ok(self.owner, "put", f"wages/people/{gone.id}", {"kind": "month", "amount": 3000000, "until": "2026-06-15"})
        self.assertEqual(self.ok(self.owner, "post", f"wages/runs/{run['id']}/finish")["total"], 1500000)
