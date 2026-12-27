"""The figures of the workspaces and the dashboard. Revenue here is what guests paid for settled bills, GST inside and tips not, after refunds."""

from collections import Counter, defaultdict
from datetime import timedelta

from django.db.models import Avg, Count, F, Max, Min, Q, Sum

from guests.models import Customer
from money.bills import own_percent, with_due
from money.models import Bill, Payment, Refund
from people.models import Staff
from restaurant.models import Restaurant
from service.api import kitchen_now
from service.bookings import next_bookings
from service.floor import table_state
from service.models import Order, OrderLine, Table
from staffing.models import PayRun
from staffing.times import facts
from stock.models import Entry, Item, Move
from stock.reports import percent_of


def settled_bills(since, until):
    """A bill counts on the day its last payment came in; one with nothing to pay, on its own day."""
    paid = Bill.objects.filter(status="issued", order__is_paid=True).annotate(paid_on=Max("payments__day")).order_by()
    return paid.filter(Q(paid_on__range=(since, until)) | Q(paid_on=None, day__range=(since, until)))


def settled_by_day(since, until):
    days = {since + timedelta(days=n): 0 for n in range((until - since).days + 1)}
    for row in settled_bills(since, until).values("paid_on", "day", "total"):
        days[row["paid_on"] or row["day"]] += row["total"]
    for row in Refund.objects.filter(lowers_bill=True, day__range=(since, until)).values("day").order_by("day").annotate(sum=Sum("amount")):
        days[row["day"]] -= row["sum"]
    return days


def settled(since, until):
    return sum(settled_by_day(since, until).values())


def waste_by_day(since, until):
    days = defaultdict(int)
    lost = Move.objects.filter(kind="waste", entry__status=Entry.Status.POSTED, entry__day__range=(since, until))
    for row in lost.values("entry__day").order_by("entry__day").annotate(sum=Sum("value")):
        days[row["entry__day"]] = round(-(row["sum"] or 0))
    return days


def trends(days):
    until = Restaurant.current().day_of()
    since = until - timedelta(days=days - 1)
    waste = waste_by_day(since, until)
    return [{"day": day, "revenue": revenue, "waste": waste[day]} for day, revenue in settled_by_day(since, until).items()]


def tables_now():
    """The same states as on the floor plan."""
    booked, busy = next_bookings(), defaultdict(list)
    for order in Order.objects.filter(status="open", table__isnull=False).order_by("id"):
        busy[order.table_id].append(order)
    states = Counter(table_state(table, busy[table.id], booked.get(table.id))[0] for table in Table.objects.filter(is_active=True, is_hidden=False))
    return {
        "free": states["free"],
        "busy": states["busy"],
        "reserved": states["reserved"] + states["booked"],
        "cleaning": states["cleaning"],
        "closed": states["blocked"],
    }


def part_paid():
    """Bills with some money on them that are not settled yet."""
    left = with_due(Bill.objects.filter(status="issued", order__is_paid=False)).filter(received__gt=0, due__gt=0)
    return {"count": left.count(), "due": left.aggregate(sum=Sum("due"))["sum"] or 0}


def summary(user):
    restaurant = Restaurant.current()
    today = restaurant.day_of()
    orders = Order.objects.filter(day=today).exclude(ended="joined")
    revenue = settled_by_day(min(today - timedelta(days=6), today.replace(day=1)), today)
    kitchen = OrderLine.objects.filter(is_meal=False).values("ticket")
    return {
        "revenue": {
            "today": revenue[today],
            "week": sum(value for day, value in revenue.items() if day > today - timedelta(days=7)),
            "month": sum(value for day, value in revenue.items() if day >= today.replace(day=1)),
        },
        "orders": orders.count(),
        "online": orders.filter(Order.ONLINE).count(),
        "tables": tables_now(),
        "kitchen": {
            **kitchen_now(),
            "accepted": kitchen.filter(status="accepted").distinct().count(),
            "cooking": kitchen.filter(status="cooking").distinct().count(),
        },
        "part_paid": part_paid(),
        "recent": [
            {"id": order.id, "number": order.number, "kind": order.kind, "total": order.sum, "bill_id": order.bill}
            for order in Order.objects.filter(is_paid=True, bills__status="issued")
            .annotate(sum=Max("bills__total"), bill=Max("bills__id"))
            .order_by("-bills__issued_at")[:10]
        ],
        "low_stock": Item.objects.filter(is_active=True, low_since__isnull=False).count() if user.can("see_stock") else None,
        "customers": Customer.objects.filter(erased_at=None).count() if user.can("see_customers") else None,
        "team": Staff.objects.filter(is_active=True).count() if user.can("manage_team") else None,
        "managers": Staff.objects.filter(is_active=True, role="manager").count() if user.can("manage_team") else None,
        "wages": PayRun.objects.exclude(status="paid").count() if user.can("manage_team") else None,
    }


def limits():
    """What needs nobody's yes. For discounts it is the most any cashier may give alone."""
    restaurant = Restaurant.current()
    cashiers = [own_percent(p) for p in Staff.objects.filter(is_active=True, role="cashier")]
    return {"refund": restaurant.refund_limit, "cancel": restaurant.cancel_limit, "discount_percent": f"{max(cashiers, default=0):f}"}


def waiter_figures(since, until, waiter=None):
    """How each waiter's orders went. Also what a waiter sees about themselves."""
    mine = Order.objects.filter(waiter__isnull=False, day__range=(since, until)).exclude(ended="joined").order_by()
    if waiter:
        mine = mine.filter(waiter=waiter)
    found = mine.values("waiter", "waiter__full_name").annotate(
        orders=Count("id"), completed=Count("id", filter=Q(status="closed")), cancelled=Count("id", filter=Q(status="cancelled")), guests=Sum("guests", filter=~Q(status="cancelled")),
    )  # fmt: skip
    lines = OrderLine.objects.filter(order__in=mine, part_of=None).order_by().values("order__waiter")
    sold = dict(lines.exclude(status="cancelled").annotate(sum=Sum(F("unit_price") * F("quantity"))).values_list("order__waiter", "sum"))
    served = (
        lines.exclude(served_at=None).exclude(ticket__number=None).values("order__waiter", "ticket").annotate(took=Max("served_at") - Min("ticket__sent_at"))
    )
    took, stars = defaultdict(list), {}
    for row in served:
        took[row["order__waiter"]].append(row["took"].total_seconds() / 60)
    for row in mine.filter(ratings__isnull=False).values("waiter").annotate(avg=Avg("ratings__stars"), n=Count("ratings")):
        stars[row["waiter"]] = round(row["avg"], 1), row["n"]
    tipped = Payment.objects.filter(bill__order__waiter__isnull=False, tip__gt=0, day__range=(since, until)).order_by().values("bill__order__waiter")
    tips, hours = dict(tipped.annotate(sum=Sum("tip")).values_list("bill__order__waiter", "sum")), facts(since, until, waiter)
    rows = []
    for row in found:
        times, (rating, ratings) = took[row["waiter"]], stars.get(row["waiter"], (None, 0))
        live = row["orders"] - row["cancelled"]
        worked = hours[row["waiter"]].seconds / 3600
        rows.append(
            {
                "id": row["waiter"], "name": row["waiter__full_name"], "orders": row["orders"], "completed": row["completed"], "cancelled": row["cancelled"],
                "cancelled_share": percent_of(row["cancelled"], row["orders"]), "guests": row["guests"] or 0, "sales": sold.get(row["waiter"], 0),
                "average": round(sold.get(row["waiter"], 0) / live) if live else None, "minutes": round(sum(times) / len(times), 1) if times else None,
                "rating": rating, "ratings": ratings, "tips": tips.get(row["waiter"], 0), "hours": round(worked, 1),
                "per_hour": round(sold.get(row["waiter"], 0) / worked) if worked >= 1 else None,
            }
        )  # fmt: skip
    return sorted(rows, key=lambda row: -row["sales"])
