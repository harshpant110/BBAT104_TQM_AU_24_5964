"""What stands above the reports of each tab: a few figures with a word on how they are worked out, one line over the days, and one or two rankings."""

from collections import Counter, defaultdict
from datetime import timedelta

from django.db.models import F, Sum

from books.reports import spent
from money.models import Bill, Method, Payment, Refund, Shift
from money.reports import sums
from people.access import Problem
from restaurant.models import GstStatus, Restaurant
from service.models import Order
from staffing.models import Stint
from stock.models import Item, Move

from .catalog import NO_GST, between, by_seller, gst_rows, owed, placed_orders, sold_lines
from .desk import settled_bills, settled_by_day

K = Move.Kind
SECTIONS = {}
TOP = 10


def section(name):
    def keep(make):
        SECTIONS[name] = make
        return make

    return keep


def made(cards, *ranked, line=None, days=None, since=None, until=None):
    """`cards` are (name, kind, value, how it is worked out), `ranked` (title, kind, [(name, value)]), `line` is (title, kind) of `days`."""
    found = {"cards": [dict(zip(("name", "kind", "value", "hint"), card, strict=True)) for card in cards]}
    found["ranked"] = [
        {"title": title, "kind": kind, "rows": [{"name": name, "value": value} for name, value in rows[:TOP]]} for title, kind, rows in ranked if rows
    ]
    found["line"] = line and {
        "title": line[0], "kind": line[1],
        "days": [{"day": day, "value": days.get(day, 0)} for day in (since + timedelta(days=n) for n in range((until - since).days + 1))],
    }  # fmt: skip
    return found


def best(found):
    return sorted(found.items(), key=lambda pair: (-pair[1], pair[0]))


@section("overview")
def overview(user, since, until):
    bills, back = settled_bills(since, until), Refund.objects.filter(lowers_bill=True, **between(since, until))
    days, count = settled_by_day(since, until), bills.count()
    gross, refunded, revenue = sums(bills, "total")["total"], sums(back, "amount")["amount"], sum(days.values())
    kinds = Counter()
    for rows, sign in ((bills.values_list("order__kind", "total"), 1), (back.values_list("bill__order__kind", "amount"), -1)):
        for name, value in rows:
            kinds[Order.Kind(name).label] += sign * value
    cards = [
        (
            "Total revenue",
            "money",
            revenue,
            "Paid bills in the period after discounts, minus refunds. Tax included, tips excluded. The dashboard shows the same figure.",
        ),
        ("Paid orders", "number", count, "Bills settled in the period."),
        ("Average order value", "money", round(gross / count) if count else 0, "What a paid bill came to on average, before refunds and without tips."),
        ("Refunds", "money", refunded, "Given back on paid bills in the period. Already taken off the total revenue."),
        ("Discounts given", "money", sums(bills, "discount")["discount"], "Item and bill discounts on paid bills."),
    ]
    if user.can("record_expenses") or user.can("see_profit"):
        expenses = spent(since, until)["total"]
        cards.append(("Expenses", "money", expenses, "Approved expenses dated in the period (voided ones excluded)."))
        if user.can("see_profit"):
            hint = "Total revenue minus recorded expenses. Not a profit and loss statement: food cost from stock, payroll and tax payable are not deducted."
            cards.append(("Net operating figure", "money", revenue - expenses, hint))
    return made(cards, ("Revenue by order type", "money", best(kinds)), line=("Revenue by day", "money"), days=days, since=since, until=until)


@section("sales")
def sales(user, since, until):
    after = Sum(F("amount") - F("discount"))
    lines = sold_lines(since, until)
    categories, dishes, days = Counter(), defaultdict(lambda: [0, 0]), Counter()
    for row in lines.values("dish__category__name").annotate(sum=after):
        categories[row["dish__category__name"] or "Older bills"] += row["sum"]
    for row in lines.values("name").annotate(n=Sum("quantity"), sum=after):
        dishes[row["name"]] = [row["n"], row["sum"]]
    on = {bill: paid_on or day for bill, paid_on, day in settled_bills(since, until).values_list("id", "paid_on", "day")}
    for row in lines.values("bill").annotate(sum=after):
        days[on[row["bill"]]] += row["sum"]
    most = sorted(dishes.items(), key=lambda pair: (-pair[1][0], -pair[1][1]))
    top, day = best(categories), max(days.items(), key=lambda pair: pair[1], default=None)
    return made(
        [
            ("Item sales", "money", sum(days.values()), "Value of items sold on paid bills after item discounts, before bill-level discounts."),
            ("Items sold", "number", sum(n for n, _ in dishes.values()), "Number of dishes and drinks on paid bills."),
            ("Top category", "text", top[0][0] if top else None, "Category with the highest item sales."),
            ("Best seller", "text", most[0][0] if most else None, "Item sold the most times."),
            ("Best day", "day", day and day[0], "Day with the highest item sales."),
        ],
        ("Sales by category", "money", top), ("Top-selling items", "money", [(name, value) for name, (_, value) in most]),
        line=("Item sales by day", "money"), days=days, since=since, until=until,
    )  # fmt: skip


@section("payments")
def payments(user, since, until):
    paid = Payment.objects.filter(**between(since, until)).order_by()
    ways = {row["method"]: row["sum"] for row in paid.values("method").annotate(sum=Sum("amount"))}
    days = {row["day"]: row["sum"] for row in paid.values("day").annotate(sum=Sum("amount"))}
    collected, refunded = sum(ways.values()), sums(Refund.objects.filter(**between(since, until)), "amount")["amount"]
    way = lambda method: ways.get(method, 0)  # noqa: E731
    return made(
        [
            ("Collected", "money", collected, "All payments recorded in the period."),
            ("Cash", "money", way("cash"), "Cash payments (net of change given)."),
            ("UPI", "money", way("upi"), "UPI payments recorded by the cashier."),
            ("Card", "money", way("card"), "Card payments recorded by the cashier."),
            ("Other methods", "money", collected - way("cash") - way("upi") - way("card"), "Wallet, bank transfer, gift card, store credit and other."),
            ("Refunds", "money", refunded, "Money given back in the period."),
            ("Net collected", "money", collected - refunded, "Collected minus refunds."),
            ("Outstanding now", "money", sum(whole - got for _, whole, got in owed(until)), "Unpaid balance on bills that are still open."),
        ],
        ("Payments by method", "money", [(Method(method).label, value) for method, value in best(ways)]),
        line=("Payments collected by day", "money"), days=days, since=since, until=until,
    )  # fmt: skip


@section("orders")
def orders(user, since, until):
    found = placed_orders(since, until)
    states, kinds, days, guests = Counter(), Counter(), Counter(), 0
    void = set(Bill.objects.filter(status="issued", cancelled_at__isnull=False, order__in=found.values("id")).values_list("order", flat=True))
    for order in found.only("id", "status", "is_paid", "kind", "day", "guests"):
        states["Voided" if order.id in void else "Paid" if order.is_paid else "Cancelled" if order.status == "cancelled" else "Open"] += 1
        kinds[order.kind] += 1
        days[order.day] += order.kind == "dine_in"
        guests += (order.guests or 0) if order.is_paid else 0
    return made(
        [
            ("Orders placed", "number", sum(kinds.values()), "All orders opened in the period, whatever happened to them."),
            ("Dine-in", "number", kinds["dine_in"], "Table orders, including QR table orders."),
            ("Takeaway", "number", kinds["takeaway"], "Counter and website takeaway orders."),
            ("Completed", "number", states["Paid"], "Orders paid in full."),
            ("Cancelled", "number", states["Cancelled"], "Orders cancelled with a reason."),
            ("Still open", "number", states["Open"], "Orders not yet paid or cancelled."),
            ("Guests served", "number", guests, "Guest count recorded on paid dine-in orders."),
        ],
        ("Orders by status", "number", best(states)), ("Orders by type", "number", [(Order.Kind(kind).label, n) for kind, n in best(kinds)]),
        line=("Dine-in orders by day", "number"), days=days, since=since, until=until,
    )  # fmt: skip


@section("inventory")
def inventory(user, since, until):
    items = Item.objects.filter(is_active=True)
    moves = Move.objects.filter(**between(since, until)).order_by()
    used = moves.filter(kind__in=(K.SALE, K.BACK, K.USED))
    worth = lambda rows: abs(round(rows.aggregate(sum=Sum("value"))["sum"] or 0))  # noqa: E731
    days = {row["day"]: -round(row["sum"] or 0) for row in used.values("day").annotate(sum=Sum("value"))}
    low = items.filter(low_since__isnull=False)
    most = used.values("item__name", "item__unit").annotate(sum=-Sum("amount")).order_by("-sum")[:TOP]
    return made(
        [
            ("Stock items", "number", items.count(), "Active ingredients and stocked products."),
            ("Low stock", "number", low.count(), "Items at or below their reorder level now."),
            ("Stock value now", "money", round(sum(max(item.on_hand, 0) * (item.cost or 0) for item in items)), "Current quantity × average cost."),
            ("Consumption", "money", worth(used), "Cost of stock used by sales and production in the period."),
            ("Wastage", "money", worth(moves.filter(kind=K.WASTE)), "Cost of stock recorded as waste in the period."),
            ("Received", "money", worth(moves.filter(kind__in=(K.DELIVERY, K.OPENING))), "Cost of stock received in the period."),
        ],
        ("Most used (quantity)", "amount", [(f"{row['item__name']} ({row['item__unit']})", row["sum"]) for row in most]),
        ("Low stock now (quantity left)", "amount", [(f"{item.name} ({item.unit})", item.on_hand) for item in low]),
        line=("Stock used by day (value)", "money"), days=days, since=since, until=until,
    )  # fmt: skip


@section("staff")
def staff(user, since, until):
    if not user.can("plan_staff"):
        raise Problem(403, "not_allowed", "You may not see this.")
    people, days, shifts = defaultdict(float), defaultdict(float), 0
    for stint in Stint.objects.filter(**between(since, until)).select_related("person"):
        hours = stint.seconds / 3600 if stint.ended_at else 0
        people[stint.person.full_name] += hours
        days[stint.day] += hours
        shifts += 1
    tills = Shift.objects.filter(**between(since, until)).prefetch_related("counts")
    last = [max(shift.counts.all(), key=lambda count: count.id, default=None) for shift in tills]
    return made(
        [
            ("Staff on duty", "number", len(people), "People who clocked in during the period."),
            ("Attendance shifts", "number", shifts, "Clock-ins in the period."),
            ("Hours worked", "hours", sum(people.values()), "Clock-in to clock-out, minus breaks."),
            ("Till shifts", "number", len(last), "Cashier till shifts opened in the period."),
            ("Till counts approved", "number", sum(shift.status == "closed" for shift in tills), "Till counts a manager approved."),
            ("Till difference", "money", sum(count.difference for count in last if count), "Counted cash minus expected cash, summed over the latest count of each till shift (negative = short)."),
        ],
        ("Hours worked by person", "hours", best({name: round(hours, 2) for name, hours in people.items()})),
        ("Sales by person who took the order", "money", [(name, sale) for name, _, sale, _ in by_seller(since, until, "waiter", "opened_by")]),
        line=("Hours worked by day", "hours"), days={day: round(hours, 2) for day, hours in days.items()}, since=since, until=until,
    )  # fmt: skip


REGISTRATION = {GstStatus.REGULAR: "Registered (regular)", GstStatus.COMPOSITION: "Registered (composition)", GstStatus.NONE: "Not registered"}


@section("gst")
def gst(user, since, until):
    rows = gst_rows(since, until, lambda key: key[:2])
    of = lambda i: sum(row[i] for row in rows)  # noqa: E731
    named = sorted(rows, key=lambda row: (-row[0][1], row[0][0]))
    return made(
        [
            ("GST registration", "text", REGISTRATION[Restaurant.current().gst_status], "From Settings > Finance > Tax & GST."),
            ("Sales value", "money", of(7), "Paid bills in the period after discounts and refunds, tax included."),
            ("Taxable value", "money", sum(row[2] for row in rows if row[0][0] != NO_GST), "Value of bills on which GST was charged, with the GST taken out. Bills with no GST charged are not included."),
            ("CGST", "money", of(3), "Central tax on intra-state supplies."),
            ("SGST", "money", of(4), "State tax on intra-state supplies."),
            ("IGST", "money", of(5), "Integrated tax on inter-state supplies."),
            ("Total GST collected", "money", of(6), "CGST + SGST + IGST on the bills."),
        ],
        ("Sales value by GST rate", "money", [(row[0][0], row[7]) for row in named]),
    )  # fmt: skip
