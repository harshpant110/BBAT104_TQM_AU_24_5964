"""One more day for the example: written once, never in the future, and the same money on every screen. And where a working day begins."""

from datetime import datetime, timedelta
from io import StringIO

from django.core.management import CommandError, call_command
from django.db.models import Count, F, Sum
from django.test import TestCase
from django.utils import timezone

from demo.clock import pretending
from demo.fill import fill
from demo.today import DONE, PLACES, RUNNING, fill_today, key
from money.models import Bill, Payment, Refund, Shift
from money.till import close_day, shift_state
from people.models import Staff
from reports.desk import summary, trends
from restaurant.models import Restaurant
from service.models import Order, OrderLine, Ticket
from staffing.models import Stint
from stock.models import Move

DAY = datetime(2026, 12, 25)
PAID = [row for row in DONE if row[3] != "cancelled"]


def at(time, days=0):
    hour, minute = map(int, time.split(":"))
    return timezone.make_aware(DAY + timedelta(days=days, hours=hour, minutes=minute))


class TodayCase(TestCase):
    @classmethod
    def setUpTestData(cls):
        with cls.clock("20:09"):  # like the example that said ₹0 for its own day
            fill("Saffron-Demo-2026")
        cls.owner = Staff.objects.get(role="owner")

    @staticmethod
    def clock(time, days=0):
        """Everything thinks it is this moment."""
        context = pretending()

        class Moment:
            def __enter__(self):
                context.__enter__().at = at(time, days)

            def __exit__(self, *wrong):
                return context.__exit__(*wrong)

        return Moment()

    def run_at(self, time, days=0):
        with self.clock(time, days):
            return fill_today()

    def revenue(self, time, days=0):
        with self.clock(time, days):
            return summary(self.owner)["revenue"]


class FillTodayTest(TodayCase):
    def test_the_day_shows_everywhere(self):
        self.assertEqual(self.revenue("22:40")["today"], 0)
        before = self.revenue("22:40")
        with self.clock("22:40"):
            before_due = summary(self.owner)["part_paid"]["due"]
        added = self.run_at("22:40")
        day = DAY.date()
        self.assertEqual(added, {"orders": len(PLACES), "bills": len(PAID) + 1, "payments": len(PAID) + 2, "refunds": 1})
        mine = Order.objects.filter(key__in=[key(day, place) for place in PLACES])
        paid = Bill.objects.filter(order__in=mine, order__is_paid=True)
        sold = paid.aggregate(sum=Sum("total"))["sum"] - Refund.objects.get(day=day).amount
        after = self.revenue("22:40")
        self.assertEqual({span: after[span] - before[span] for span in after}, {"today": sold, "week": sold, "month": sold})
        self.assertGreater(sold, 20_000_00)
        with self.clock("22:40"):
            now = summary(self.owner)
            self.assertEqual(trends(7)[-1], {"day": day, "revenue": sold, "waste": 0})
        self.assertEqual(now["orders"], 3 + len(PLACES))  # three were open already
        self.assertEqual(now["tables"]["busy"], Order.objects.filter(status="open", table__isnull=False).count())
        self.assertGreater(now["part_paid"]["due"], before_due)
        self.assertTrue(all(now["kitchen"][step] for step in ("new", "accepted", "cooking", "ready")), now["kitchen"])

    def test_everything_belongs_together(self):
        self.run_at("22:40")
        day, now = DAY.date(), at("22:40")
        mine = Order.objects.filter(key__in=[key(day, place) for place in PLACES])
        self.assertEqual(
            {row["status"]: row["n"] for row in mine.values("status").order_by("status").annotate(n=Count("id"))},
            {"cancelled": 1, "closed": len(PAID), "open": len(RUNNING)},
        )
        for order in mine.prefetch_related("lines__ticket", "bills__payments"):
            self.assertEqual({order.day, *(ticket.day for ticket in order.tickets.all())}, {day})
            self.assertTrue(order.lines.all() and all(order.opened_at <= line.ticket.sent_at <= now for line in order.lines.all()))
            self.assertTrue(all(line.served_at >= line.ready_at >= line.ticket.sent_at for line in order.lines.all() if line.served_at))
            for bill in order.bills.all():
                self.assertEqual((bill.day, bill.items_total), (day, sum(line.amount for line in order.lines.all())))
                self.assertTrue(all(payment.day == day and bill.issued_at <= payment.at <= now for payment in bill.payments.all()))
                self.assertEqual(sum(payment.amount for payment in bill.payments.all()) == bill.total, order.is_paid)
        # Nobody sat at a taken table.
        seated = list(Order.objects.filter(day=day, table__isnull=False))
        for one in seated:
            for other in seated:
                if one.id < other.id and one.table_id == other.table_id:
                    self.assertTrue((one.closed_at or now) <= other.opened_at or (other.closed_at or now) <= one.opened_at, (one, other))
        numbers = list(Bill.objects.order_by("number").values_list("issued_at", flat=True))
        self.assertEqual(numbers, sorted(numbers))
        till = Shift.objects.get(day=day)
        cash = Payment.objects.filter(day=day, method="cash").aggregate(sum=Sum("amount"))["sum"]
        self.assertEqual((till.status, shift_state(till)["expected_cash"]), ("open", till.opening_cash + cash))
        self.assertTrue(Move.objects.filter(kind="sale", at__gte=at("12:00")).exists())  # stock went down with the sales
        self.assertEqual(Stint.objects.filter(day=day, ended_at=None).count(), 5)
        self.assertFalse(OrderLine.objects.exclude(allergy="").exists() or Ticket.objects.filter(sent_at__gt=now).exists())

    def test_a_second_time_adds_nothing(self):
        self.run_at("22:40")
        tables = [Order, OrderLine, Ticket, Bill, Payment, Refund, Shift, Stint, Move]
        before = [model.objects.count() for model in tables]
        for time in ("22:40", "22:41", "23:50"):
            self.assertEqual(set(self.run_at(time).values()), {0})
        self.assertEqual([model.objects.count() for model in tables], before)

    def test_later_that_day_only_what_happened_since(self):
        self.assertEqual(self.run_at("09:00"), {"orders": 0, "bills": 0, "payments": 0, "refunds": 0})
        self.run_at("15:40")
        lunch = set(Order.objects.values_list("key", flat=True))
        self.run_at("22:40")
        keys = list(Order.objects.values_list("key", flat=True))
        self.assertTrue(lunch < set(keys))
        self.assertEqual(sorted(keys), sorted(set(keys)))
        self.assertEqual(sum(one in keys for one in (key(DAY.date(), place) for place in PLACES)), len(PLACES))

    def test_day_after_day(self):
        """The guests of yesterday went home and the till was counted, so there is always a table."""
        for days in range(6):
            self.assertEqual(self.run_at("22:40", days)["orders"], len(PLACES), days)
        old = Order.objects.filter(key__in=[key(DAY.date() + timedelta(days=days), place) for days in range(5) for place in PLACES])
        self.assertFalse(old.filter(status="open").exists())
        self.assertFalse(Bill.objects.filter(order__in=old, day__isnull=False).exclude(day=F("order__day")).exists())
        self.assertEqual(Shift.objects.filter(status="open").count(), 1)
        self.assertEqual(Stint.objects.filter(ended_at=None).count(), 5)
        self.assertEqual(Order.objects.filter(pk__lte=390, status="open").count(), 7)  # what the example itself left open is not touched

    def test_a_closed_day_stays_closed(self):
        self.run_at("15:40")
        with self.clock("16:00"):
            manager = type("Request", (), {"user": Staff.objects.get(username="manager"), "META": {}, "headers": {}})()
            close_day(manager, DAY.date(), 0, 0, "Early")
        self.assertEqual(set(self.run_at("22:40").values()), {0})

    def test_the_command(self):
        with self.clock("22:40"):
            for _ in range(2):
                call_command("fill_demo_today", stdout=(out := StringIO()))
        self.assertIn("Added 0 orders, 0 bills, 0 payments, 0 refunds", out.getvalue())
        Staff.objects.filter(username="chef").update(is_active=False)
        with self.assertRaisesMessage(CommandError, "This is not the example"):
            call_command("fill_demo_today", stdout=StringIO())


class RealRestaurantTest(TestCase):
    def test_it_is_never_filled(self):
        with self.assertRaisesMessage(CommandError, "This is not the example"):
            call_command("fill_demo_today", stdout=StringIO())
        self.assertFalse(Order.objects.exists())


class DayBoundaryTest(TodayCase):
    """A working day goes from 4 in the morning to 4 in the morning, by the clock in India."""

    def test_when_a_payment_counts(self):
        self.run_at("22:40")
        today = self.revenue("22:40")["today"]
        for time, days, is_still_today in (
            ("23:59", 0, True),
            ("00:00", 1, True),
            ("00:30", 1, True),
            ("03:59", 1, True),
            ("04:00", 1, False),
            ("05:30", 1, False),
        ):
            with self.subTest(time):
                self.assertEqual(self.revenue(time, days)["today"], today if is_still_today else 0)
        with self.clock("00:30", 1):
            self.assertEqual(Restaurant.current().day_of(), DAY.date())
        Restaurant.objects.update(day_starts_at=0)
        self.assertEqual((self.revenue("23:59")["today"], self.revenue("00:00", 1)["today"]), (today, 0))

    def test_seven_days_and_the_month(self):
        self.run_at("22:40")
        now, today = self.revenue("22:40"), self.revenue("22:40")["today"]
        with self.clock("22:40"):
            days = {row["day"]: row["revenue"] for row in trends(30)}
        self.assertEqual(now["week"], sum(days[DAY.date() - timedelta(days=n)] for n in range(7)))
        self.assertEqual(now["month"], sum(value for day, value in days.items() if day.month == 12))
        self.assertGreaterEqual(self.revenue("22:40", 6)["week"], today)
        self.assertEqual(self.revenue("22:40", 7)["week"], 0)
        self.assertEqual(self.revenue("03:59", 7)["month"], now["month"])  # 1 January, but still the evening of the 31st
        self.assertEqual(self.revenue("04:00", 7)["month"], 0)
