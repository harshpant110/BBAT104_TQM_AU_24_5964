"""The first page: figures next to those of earlier periods, and how each person arranged it."""

from datetime import timedelta

from django.utils import timezone

from money.models import Bill, Refund
from money.reports import buckets, sums
from restaurant.models import Restaurant
from stock.reports import percent_of

SPANS = {"week": (7, "day"), "month": (30, "day"), "quarter": (91, "week"), "year": (365, "month")}
CARDS = [
    "waiting", "unusual", "quick", "clock", "myday", "collect", "owed", "mytill", "service", "orders", "tables", "bookings", "staff", "stock", "target", "trends", "chart",
    "revenue", "received", "period", "refunds", "expenses", "tills", "activity",
]  # fmt: skip
STANDARD = {"cards": CARDS, "hidden": [], "span": "month"}


def arranged(user):
    """Their own order. Cards that came later stand at the end, and ones that no longer exist are gone."""
    # Who runs the restaurant sees everybody's figures, so their own ones are there only when they want them.
    mine = {**STANDARD, "hidden": ["myday", "mytill"] if user.can("see_sales") else [], **user.home}
    cards = [card for card in mine["cards"] if card in CARDS]
    return {"cards": cards + [card for card in CARDS if card not in cards], "hidden": [card for card in mine["hidden"] if card in CARDS], "span": mine["span"]}


def revenue_until(since, until, moment):
    """Like the revenue in money.reports, but only what was sold before a moment, to compare an unfinished day fairly."""
    sold = Bill.objects.filter(status="issued", day__range=(since, until), issued_at__lte=moment)
    back = Refund.objects.filter(lowers_bill=True, day__range=(since, until), at__lte=moment)
    return sums(sold, "taxable")["taxable"] - sums(back, "taxable")["taxable"]


def same_day(day, months):
    """This day some months before, or the last day of that month when it is shorter."""
    for _ in range(months):
        end = day.replace(day=1) - timedelta(days=1)
        day_number = min(day.day, end.day)
        day = end.replace(day=day_number)
    return day


def trends():
    """Today, this week, this month and this year so far, each next to the same stretch of the one before."""
    today, now = Restaurant.current().day_of(), timezone.now()
    monday, first = today - timedelta(days=today.weekday()), today.replace(day=1)
    january = today.replace(month=1, day=1)
    month_ago, year_ago = same_day(today, 1), same_day(today, 12)
    rows = []
    for name, than, since, old_since, old_today in (
        ("Today", "yesterday", today, today - timedelta(days=1), today - timedelta(days=1)),
        ("This week", "last week", monday, monday - timedelta(days=7), today - timedelta(days=7)),
        ("This month", "last month", first, month_ago.replace(day=1), month_ago),
        ("This year", "last year", january, year_ago.replace(month=1, day=1), year_ago),
    ):
        value = revenue_until(since, today, now)
        before = revenue_until(old_since, old_today, now - (today - old_today))
        rows.append({"name": name, "than": than, "value": value, "before": before, "change": percent_of(value - before, before)})
    return rows


def chart(span):
    days, step = SPANS[span]
    today = Restaurant.current().day_of()
    return {"step": step, "rows": buckets(today - timedelta(days=days - 1), today, step)}
