"""What the Owner should know about: figures above the limits they set. Worked out from the records each time, never stored."""

from collections import defaultdict
from datetime import timedelta

from django.db.models import Count, F, Q, Sum
from django.utils import timezone

from books.models import Expense
from books.reports import month_of
from guests.kiosk import MANY, bursts
from money.models import Bill, Refund, Shift
from money.reports import figures
from people.models import Staff
from restaurant.backups import is_late
from restaurant.models import Restaurant
from restaurant.words import percent, rupees
from service.models import OrderLine

from .catalog import report
from .models import SeenAlert
from .tables import Made, Table

MONTHS = 3  # what an expense category is compared with


def unusual(since, until):
    """[{key, day, kind, text, to}], the newest day first."""
    rules, days, found = Restaurant.current(), {"day__range": (since, until)}, []

    def add(key, day, kind, text, to):
        found.append({"key": key, "day": day, "kind": kind, "text": text, "to": to})

    if rules.watch_discount_percent is not None:
        for b in Bill.objects.filter(status="issued", discount__gt=0, discount__gte=F("items_total") * rules.watch_discount_percent / 100, **days).select_related("issued_by"):
            off = percent(round(100 * b.discount / b.items_total))
            add(f"discount-{b.id}", b.day, "Discount", f"{off} off bill {b.number}, {rupees(b.discount)}, by {b.issued_by or 'a guest online'}", f"/bills/{b.id}")
    if rules.watch_refund is not None:
        for r in Refund.objects.filter(amount__gte=max(rules.watch_refund, 1), **days).select_related("bill", "by"):
            add(f"refund-{r.id}", r.day, "Refund", f"{rupees(r.amount)} given back on bill {r.bill.number} by {r.by or 'the provider'}: {r.reason}", f"/bills/{r.bill_id}")
    if rules.watch_cancels is not None:
        count = defaultdict(int)
        lines = OrderLine.objects.filter(status="cancelled", refused=False, part_of=None, cancelled_by__isnull=False, order__day__range=(since, until)).exclude(ticket__number=None)
        for row in lines.values("cancelled_by", "order__day").order_by().annotate(n=Count("id")):
            count[row["cancelled_by"], row["order__day"]] += row["n"]
        for row in Bill.objects.filter(status="cancelled", cancelled_by__isnull=False, **days).values("cancelled_by", "day").order_by().annotate(n=Count("id")):
            count[row["cancelled_by"], row["day"]] += row["n"]
        names = dict(Staff.objects.filter(pk__in={who for who, _ in count}).values_list("id", "full_name"))
        for (who, day), n in count.items():
            if n >= max(rules.watch_cancels, 1):
                add(f"cancels-{who}-{day}", day, "Cancelled", f"{names[who]} cancelled {n} dishes or bills in one day", "/reports?show=refunds")
    if rules.watch_till_difference is not None:
        for shift in Shift.objects.filter(counts__isnull=False, **days).distinct().select_related("cashier").prefetch_related("counts"):
            last = max(shift.counts.all(), key=lambda count: count.id)
            if last.difference and abs(last.difference) >= rules.watch_till_difference:
                add(f"till-{last.id}", shift.day, "Till", f"{shift}: {rupees(abs(last.difference))} {'missing' if last.difference < 0 else 'too much'}", "/tills")
    for day, at in bursts(since, until):
        add(f"kiosk-{at:%Y%m%d%H%M%S}", day, "Kiosk", f"{MANY} orders from the kiosk within 5 minutes, at {timezone.localtime(at):%I:%M %p}. Is its address still secret?", "/kiosk")
    if rules.watch_expense_rise is not None:
        found += risen(until, rules.watch_expense_rise)
    if rules.sales_target:
        today, day = rules.day_of(), since
        while day <= min(until, today):
            sold = figures(day, day)["revenue"]
            if sold >= rules.sales_target:
                add(f"target-{day}", day, "Target", f"The target of {rupees(rules.sales_target)} was reached: {rupees(sold)}", "/reports")
            elif sold and day < today:  # nothing sold at all: the restaurant was closed
                add(f"target-{day}", day, "Target", f"{rupees(sold)} sold, {rupees(rules.sales_target - sold)} below the target", "/reports")
            day += timedelta(days=1)
    return sorted(found, key=lambda row: row["day"], reverse=True)


def risen(until, most):
    """Categories that cost far more in this month than in the three months before it."""
    first, last = month_of(until)
    before = first
    for _ in range(MONTHS):
        before = month_of(before - timedelta(days=1))[0]
    rows = Expense.objects.filter(status="approved", day__range=(before, min(until, last))).values("category", "category__name").order_by()
    found = []
    for row in rows.annotate(now=Sum("amount", filter=Q(day__gte=first), default=0), then=Sum("amount", filter=Q(day__lt=first), default=0)):
        usual = row["then"] / MONTHS
        if usual and row["now"] > usual * (100 + most) / 100:
            text = f"{row['category__name']}: {rupees(row['now'])} in {first:%B}, usually {rupees(round(usual / 100) * 100)} a month"
            found.append({"key": f"rise-{row['category']}-{first:%Y%m}", "day": until, "kind": "Expenses", "text": text, "to": "/expenses"})
    return found


def news():
    """What is new for the Owner: from yesterday and today, and not looked at yet."""
    today = Restaurant.current().day_of()
    found = unusual(today - timedelta(days=1), today)
    if is_late():
        found.insert(0, {"key": f"backup-{today}", "day": today, "kind": "Backup", "text": "No good copy of your data was made lately", "to": "/backups"})
    seen = set(SeenAlert.objects.filter(key__in=[row["key"] for row in found]).values_list("key", flat=True))
    return [row for row in found if row["key"] not in seen]


def forget_old():
    SeenAlert.objects.filter(at__lt=timezone.now() - timedelta(days=60)).delete()
    return 0


@report("unusual", "Owner", "Unusual activity", "High discounts and refunds, many cancellations, till differences, expenses that rise, and the sales target.", "edit_money_rules")
def unusual_report(since, until):
    rows = [[row["day"], row["kind"], row["text"]] for row in unusual(since, until)]
    return Made([], [Table("What stood out", [("Day", "day"), ("What", "text"), ("Details", "text")], rows)], "The limits are under Money rules.")
