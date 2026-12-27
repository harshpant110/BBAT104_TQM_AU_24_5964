"""Every report by name: who may see it, and how it is made.

A report is a function of two days that gives one table. Sales are the bills settled in those days, as on the workspaces and in the books.
"""

from collections import Counter, defaultdict
from collections.abc import Callable
from datetime import datetime, time, timedelta
from decimal import Decimal
from typing import NamedTuple

from django.db.models import Count, Max, Q, Sum
from django.db.models.functions import Coalesce, ExtractHour, ExtractIsoWeekDay, TruncMonth
from django.utils import timezone

from guests.models import Customer
from money.bills import with_due
from money.maths import share
from money.models import Bill, BillLine, BillTax, Discount, Method, Payment, Refund, Shift
from money.pdf import credited_taxes
from people.access import Problem
from people.models import Staff
from restaurant.models import Restaurant
from restaurant.sheets import every_row
from service.floor import add_totals, total
from service.models import Booking, Dish, Order, OrderLine, Supply
from staffing.models import Stint
from stock.models import Entry, EntryLine, Item, Move, Recipe, Sold
from stock.reports import percent_of, recipe_list

from .desk import settled_bills
from .tables import Table

K = Move.Kind
WALK_IN = "Walk-in"
ONLINE = "Guest, online"  # nobody of the staff was needed


class Report(NamedTuple):
    code: str
    group: str
    name: str
    needs: str  # a permission on top of the sales figures, or ""
    make: Callable


REPORTS = {}


def report(code, group, name, needs=""):
    def keep(make):
        REPORTS[code] = Report(code, group, name, needs, make)
        return make

    return keep


def may_see(user, found):
    return user.can("see_sales") and (not found.needs or user.can(found.needs))


def named(code, user):
    """The report, for someone who may see it. Anything else does not exist for them."""
    found = REPORTS.get(code)
    if not found or not may_see(user, found):
        raise Problem(404, "not_found", "That was not found.")
    return found


def between(since, until):
    return {"day__range": (since, until)}


def total_of(rows, *columns, width, says=None):
    """The last line: sums of the columns named, and `says` ("12 bills") in the second one."""
    line = ["Total", *[None] * (width - 1)]
    if says:
        line[1] = says
    for i in columns:
        line[i] = sum(row[i] or 0 for row in rows)
    return line


def clock(moment):
    return f"{timezone.localtime(moment):%H:%M}"


def paid_bills(since, until):
    """Settled bills with the moment the last money came in, and the tips on top."""
    return settled_bills(since, until).annotate(settled_at=Coalesce(Max("payments__at"), "issued_at"), tips=Coalesce(Sum("payments__tip"), 0))


def sold_lines(since, until):
    return BillLine.objects.filter(bill__in=settled_bills(since, until).values("id")).order_by()


def within(field, since, until):
    """Moments of these working days, which end some hours after midnight."""
    early = timedelta(hours=Restaurant.current().day_starts_at)
    first, last = (timezone.make_aware(datetime.combine(day, time.min)) + early for day in (since, until + timedelta(days=1)))
    return {f"{field}__gte": first, f"{field}__lt": last}


def placed_orders(since, until, by="day"):
    """Orders somebody ordered something on. A table marked as busy by hand has none."""
    days = {"day__range": (since, until)} if by == "day" else within(by, since, until)
    return Order.objects.filter(**days).exclude(ended="joined").filter(pk__in=OrderLine.objects.values("order")).order_by()


# ---------------------------------------------------------------- sales


@report("days", "Sales", "Daily sales")
def per_day(since, until):
    days = defaultdict(lambda: [0, 0, 0, 0, 0])
    for bill in paid_bills(since, until):
        for i, value in enumerate((1, bill.total, bill.tax, bill.discount, bill.tips)):
            days[bill.paid_on or bill.day][i] += value
    rows = [[day, *sums] for day, sums in sorted(days.items())]
    head = [
        ("Date", "day"),
        ("Orders", "number"),
        ("Sales before refunds (excl. tips)", "money"),
        ("Tax included", "money"),
        ("Discounts", "money"),
        ("Tips", "money"),
    ]
    return Table(head, rows, total_of(rows, 1, 2, 3, 4, 5, width=6))


def by_dish(since, until):
    found = sold_lines(since, until).values("dish", "name").annotate(count=Sum("quantity"), sale=Sum("amount"))
    return [(row["dish"], row["name"], row["count"], row["sale"]) for row in found]


ITEM_HEAD = [("Item", "text"), ("Quantity", "number"), ("Revenue", "money")]
SHORT = 25  # rows of the two lists about the best and the worst


@report("dishes", "Sales", "Sales by item")
def dishes(since, until):
    return Table(ITEM_HEAD, [list(row[1:]) for row in sorted(by_dish(since, until), key=lambda row: (-row[3], row[1]))])


@report("categories", "Sales", "Sales by category")
def categories(since, until):
    found = sold_lines(since, until).values("dish__category__name").annotate(count=Sum("quantity"), sale=Sum("amount")).order_by("-sale")
    return Table(
        [("Category", "text"), ("Quantity", "number"), ("Revenue", "money")],
        [[row["dish__category__name"] or "Older bills", row["count"], row["sale"]] for row in found],
    )


@report("popular", "Sales", "Popular items")
def popular(since, until):
    return Table(ITEM_HEAD, [list(row[1:]) for row in sorted(by_dish(since, until), key=lambda row: (-row[2], row[1]))[:SHORT]])


@report("slow", "Sales", "Slow movers")
def slow(since, until):
    sold = defaultdict(lambda: [0, 0])
    for dish, _, count, sale in by_dish(since, until):
        sold[dish][0] += count
        sold[dish][1] += sale
    menu = Dish.objects.filter(is_active=True, category__is_active=True)
    return Table(ITEM_HEAD, sorted(([dish.name, *sold[dish.id]] for dish in menu), key=lambda row: (row[1], row[0]))[:SHORT])


@report("discounts", "Sales", "Discounts & coupons")
def discounts(since, until):
    rows, opens = [], []
    given = defaultdict(list)
    for one in Discount.objects.filter(removed_at=None, taken_off__gt=0, bill__in=settled_bills(since, until).values("id")).select_related(
        "voucher", "happy_hour", "given_by"
    ):
        given[one.bill_id].append(one)
    several = lambda words: " + ".join(dict.fromkeys(filter(None, words)))  # noqa: E731
    for bill in every_row(paid_bills(since, until).filter(discount__gt=0).select_related("order").order_by("settled_at", "id")):
        mine = given[bill.id]
        rows.append(
            [
                bill.order.number, bill.paid_on or bill.day, bill.discount, several(d.voucher and d.voucher.code for d in mine), several(d.happy_hour and d.happy_hour.name for d in mine),
                several(d.reason for d in mine if not d.offer), several(d.given_by and d.given_by.full_name for d in mine),
            ]
        )  # fmt: skip
        opens.append(bill.order_id)
    head = [("Order", "text"), ("Date", "day"), ("Discount", "money"), ("Coupon", "text"), ("Happy hour", "text"), ("Reason", "text"), ("Given by", "text")]
    return Table(head, rows, total_of(rows, 2, width=7, says=f"{len(rows)} bills"), opens)


WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


@report("hours", "Sales", "Peak hours")
def hours(since, until):
    slots = defaultdict(lambda: [0, 0])
    for week, hour, sale in (
        paid_bills(since, until).annotate(week=ExtractIsoWeekDay("settled_at"), hour=ExtractHour("settled_at")).values_list("week", "hour", "total")
    ):
        slots[week, hour][0] += 1
        slots[week, hour][1] += sale
    rows = [[WEEK[week - 1], f"{hour:02d}:00", *sums] for (week, hour), sums in sorted(slots.items(), key=lambda slot: (-slot[1][0], slot[0]))]
    return Table([("Day", "text"), ("Hour", "text"), ("Orders", "number"), ("Sales", "money")], rows)


@report("margins", "Sales", "Food cost & margins", "see_profit")
def margins(since, until):
    sold = Counter()
    for dish, _, count, _ in by_dish(since, until):
        sold[dish] += count
    rows = [
        [d["name"], d["price"], d["cost"], d["margin"], percent_of(d["margin"], d["price"]), sold[d["id"]], d["margin"] * sold[d["id"]]]
        for d in recipe_list()["dishes"]
        if d["cost"] is not None
    ]
    head = [
        ("Item", "text"),
        ("Price", "money"),
        ("Recipe cost", "money"),
        ("Margin", "money"),
        ("Margin %", "percent"),
        ("Units sold", "number"),
        ("Total margin", "money"),
    ]
    return Table(head, sorted(rows, key=lambda row: (-row[6], row[0])))


@report("customers", "Sales", "Top customers", "see_customers")
def customers(since, until):
    spent = defaultdict(lambda: [0, 0])
    for who, sale in paid_bills(since, until).exclude(order__customer=None).values_list("order__customer", "total"):
        spent[who][0] += 1
        spent[who][1] += sale
    best = sorted(spent.items(), key=lambda pair: -pair[1][1])[:50]
    people = Customer.objects.in_bulk([who for who, _ in best])
    head = [("Customer", "text"), ("Phone", "text"), ("Orders", "number"), ("Spend", "money"), ("Loyalty points", "number")]
    return Table(head, [[people[who].name, people[who].phone, *sums, people[who].points] for who, sums in best])


@report("returning", "Sales", "New vs returning customers", "see_customers")
def returning(since, until):
    months = defaultdict(set)
    for month, who in (
        paid_bills(since, until).exclude(order__customer=None).annotate(month=TruncMonth(Coalesce("paid_on", "day"))).values_list("month", "order__customer")
    ):
        months[month].add(who)
    came = set().union(*months.values())
    before = set(Bill.objects.filter(status="issued", order__is_paid=True, day__lt=since, order__customer__in=came).values_list("order__customer", flat=True))
    rows = [[f"{month:%Y-%m}", len(who - before), len(who & before), percent_of(len(who & before), len(who))] for month, who in sorted(months.items())]
    return Table([("Month", "month"), ("New customers", "number"), ("Returning customers", "number"), ("Returning %", "percent")], rows)


# ---------------------------------------------------------------- payments


def credited(bills):
    """{bill id: what went back to the guest for good}"""
    return dict(Refund.objects.filter(lowers_bill=True, bill__in=bills).values_list("bill").order_by().annotate(sum=Sum("amount")))


def where(order):
    """T4, or the name of a table that has one."""
    name = order.table.name if order.table else ""
    return f"T{name}" if name.isdigit() else name


@report("bills", "Payments", "All bills (day book)")
def every_bill(since, until):
    found = every_row(paid_bills(since, until).select_related("order__table", "order__customer", "issued_by").order_by("settled_at", "id"))
    back, ways = credited(settled_bills(since, until).values("id")), defaultdict(dict)
    for bill, method in Payment.objects.filter(bill__in=settled_bills(since, until).values("id")).order_by("id").values_list("bill", "method"):
        ways[bill][Method(method).label] = True
    rows = [
        [
            b.paid_on or b.day, clock(b.settled_at), b.number, b.order.get_kind_display(), b.customer_name or b.order.guest_name or (b.order.customer.name if b.order.customer else WALK_IN),
            where(b.order), " + ".join(ways[b.id]), b.discount, b.tax, b.tips, b.total, back.get(b.id, 0), b.issued_by.full_name if b.issued_by else ONLINE,
            f"Voided: {b.cancel_reason}" if b.cancelled_at else "",
        ]
        for b in found
    ]  # fmt: skip
    head = [
        ("Date", "day"), ("Time", "text"), ("Bill no.", "text"), ("Type", "text"), ("Customer", "text"), ("Table", "text"), ("Paid by", "text"), ("Discount", "money"), ("Tax included", "money"),
        ("Tips", "money"), ("Total", "money"), ("Refunded", "money"), ("Billed by", "text"), ("Void", "text"),
    ]  # fmt: skip
    foot = total_of(rows, 7, 8, 9, 10, 11, width=14)
    foot[2] = f"{len(rows)} bills"
    return Table(head, rows, foot, [b.order_id for b in found])


@report("payments", "Payments", "Payment methods")
def payments(since, until):
    found = (
        Payment.objects.filter(bill__status="issued", bill__order__is_paid=True, **between(since, until))
        .values("method")
        .order_by()
        .annotate(n=Count("id"), sum=Sum("amount"))
    )
    rows = [[Method(row["method"]).label, row["n"], row["sum"]] for row in found.order_by("-sum")]
    return Table([("Method", "text"), ("Payments", "number"), ("Amount", "money")], rows, total_of(rows, 1, 2, width=3))


@report("refunds", "Payments", "Refunds")
def refunds(since, until):
    found = every_row(Refund.objects.filter(**between(since, until)).select_related("bill", "by", "approval__decided_by").order_by("id"))
    rows = [
        [
            r.day,
            r.bill.number,
            r.amount,
            Method(r.method).label,
            r.reason,
            r.by.full_name if r.by else ONLINE,
            r.approval.decided_by.full_name if r.approval else "",
        ]
        for r in found
    ]
    head = [
        ("Date", "day"),
        ("Bill no.", "text"),
        ("Amount", "money"),
        ("Refunded as", "text"),
        ("Reason", "text"),
        ("Refunded by", "text"),
        ("Approved by", "text"),
    ]
    return Table(head, rows, total_of(rows, 2, width=7, says=f"{len(rows)} refunds"), [r.bill.order_id for r in found])


def owed(until):
    """(order, total, paid) of every order up to that day that still has something to pay."""
    unpaid = (
        Order.objects.filter(Q(status="open") | Q(status="closed", is_billed=True, is_paid=False), day__lte=until)
        .select_related("table")
        .prefetch_related("lines")
        .order_by("opened_at")
    )
    bills = {bill.order_id: bill for bill in with_due(Bill.objects.filter(status="issued", order__in=unpaid))}
    found = []
    for order in add_totals(list(unpaid)):
        bill = bills.get(order.id)
        sums = (bill.total - bill.credited, bill.received) if bill else (total(order), 0)
        if sums[0] > sums[1]:
            found.append((order, *sums))
    return found


@report("unpaid", "Payments", "Outstanding payments")
def unpaid(since, until):
    found = owed(until)
    rows = [
        [o.day, o.number, o.get_kind_display(), where(o), "Yes" if o.bill_asked_at or o.is_billed else "No", whole, paid, whole - paid]
        for o, whole, paid in found
    ]
    head = [
        ("Date", "day"),
        ("Bill no.", "text"),
        ("Type", "text"),
        ("Table", "text"),
        ("Bill asked for", "text"),
        ("Total", "money"),
        ("Paid", "money"),
        ("Balance due", "money"),
    ]
    return Table(head, rows, total_of(rows, 5, 6, 7, width=8, says=f"{len(rows)} bills"), [order.id for order, _, _ in found])


TILL_STATES = {"open": "Open", "counted": "Submitted", "recount": "Rejected", "closed": "Approved"}


@report("tills", "Payments", "Till shifts and cash reconciliation")
def tills(since, until):
    rows = []
    for shift in Shift.objects.filter(**between(since, until)).select_related("cashier").prefetch_related("counts__reviewed_by").order_by("opened_at"):
        last = max(shift.counts.all(), key=lambda count: count.id, default=None)
        rows.append(
            [
                shift.day, clock(shift.opened_at), shift.cashier.full_name, TILL_STATES[shift.status], shift.opening_cash,
                *((last.expected, last.counted, last.difference, last.reviewed_by.full_name if last.reviewed_by else None) if last else [None] * 4),
            ]
        )  # fmt: skip
    head = [
        ("Date", "day"), ("Opened", "text"), ("Cashier", "text"), ("Status", "text"), ("Opening float", "money"), ("Expected cash", "money"), ("Counted cash", "money"), ("Difference", "money"),
        ("Decided by", "text"),
    ]  # fmt: skip
    return Table(head, rows, total_of(rows, 5, 6, 7, width=9, says=f"{len(rows)} shifts"))


# ---------------------------------------------------------------- orders


@report("kinds", "Orders", "Orders by type")
def kinds(since, until):
    found = placed_orders(since, until).values("kind").annotate(
        n=Count("id"), paid=Count("id", filter=Q(is_paid=True)), cancelled=Count("id", filter=Q(status="cancelled")), open=Count("id", filter=Q(is_paid=False) & ~Q(status="cancelled")),
    )  # fmt: skip
    sales = dict(
        Bill.objects.filter(status="issued", order__in=placed_orders(since, until).filter(is_paid=True).values("id"))
        .values_list("order__kind")
        .order_by()
        .annotate(sum=Sum("total"))
    )
    rows = []
    for row in found.order_by("-n"):
        sale = sales.get(row["kind"], 0)
        rows.append(
            [Order.Kind(row["kind"]).label, row["n"], row["paid"], row["cancelled"], row["open"], sale, round(sale / row["paid"]) if row["paid"] else 0]
        )
    head = [
        ("Type", "text"),
        ("Orders", "number"),
        ("Completed", "number"),
        ("Cancelled", "number"),
        ("Open", "number"),
        ("Sales", "money"),
        ("Average bill", "money"),
    ]
    return Table(head, rows, total_of(rows, 1, 2, 3, 4, 5, width=7))


ENDED = {"": "Staff", "staff": "Staff", "guest": "Guest", "declined": "Declined online order", "unpaid": "Not paid in time"}


@report("cancelled", "Orders", "Cancelled bills")
def cancelled(since, until):
    found = every_row(placed_orders(since, until, by="closed_at").filter(status="cancelled").prefetch_related("lines__cancelled_by").order_by("closed_at"))
    rows = []
    for order in found:
        lines = [line for line in order.lines.all() if line.part_of_id is None]
        who = next((line.cancelled_by.full_name for line in lines if line.cancelled_by), "Guest" if order.ended == "guest" else "")
        source = "Kitchen refused" if lines and all(line.refused for line in lines) else ENDED[order.ended]
        rows.append(
            [
                Restaurant.current().day_of(order.closed_at),
                order.number,
                sum(line.unit_price * line.quantity for line in lines),
                source,
                order.cancel_reason,
                who,
            ]
        )
    head = [("Date cancelled", "day"), ("Bill no.", "text"), ("Bill value", "money"), ("Source", "text"), ("Reason", "text"), ("Cancelled by", "text")]
    return Table(head, rows, total_of(rows, 2, width=6, says=f"{len(rows)} bills"), [order.id for order in found])


@report("voided", "Orders", "Voided bills")
def voided(since, until):
    found = every_row(with_due(Bill.objects.filter(**within("cancelled_at", since, until))).select_related("cancelled_by").order_by("cancelled_at"))
    rows = [
        [
            Restaurant.current().day_of(b.cancelled_at),
            b.number,
            "paid, refunded" if b.status == "issued" else "cancelled",
            b.total,
            b.paid,
            b.refunded,
            b.cancel_reason,
            b.cancelled_by.full_name,
        ]
        for b in found
    ]
    head = [
        ("Date voided", "day"),
        ("Bill no.", "text"),
        ("Bill was", "text"),
        ("Bill total", "money"),
        ("Paid", "money"),
        ("Refunded", "money"),
        ("Reason", "text"),
        ("Voided by", "text"),
    ]
    return Table(head, rows, total_of(rows, 3, 4, 5, width=8, says=f"{len(rows)} bills"), [b.order_id for b in found])


@report("tables", "Orders", "Table turnover")
def tables(since, until):
    visits = defaultdict(lambda: [0, 0, 0])
    for name, opened, settled, sale in (
        paid_bills(since, until).exclude(order__table=None).values_list("order__table__name", "order__opened_at", "settled_at", "total")
    ):
        for i, value in enumerate((1, sale, (settled - opened).total_seconds() / 60)):
            visits[name][i] += value
    rows = [
        [f"Table {name}" if name.isdigit() else name, n, sale, round(took / n, 2)]
        for name, (n, sale, took) in sorted(visits.items(), key=lambda pair: (-pair[1][0], pair[0]))
    ]
    return Table([("Table", "text"), ("Orders", "number"), ("Revenue", "money"), ("Avg minutes per order", "number")], rows)


@report("bookings", "Orders", "Reservations")
def bookings(since, until):
    found = Counter(), Counter()
    for status, n, guests in (
        Booking.objects.filter(starts_at__date__range=(since, until)).values_list("status").order_by().annotate(n=Count("id"), guests=Sum("guests"))
    ):
        for counter, value in zip(found, (n, guests), strict=True):
            counter[Booking.Status(status).label] += value
    return Table([("Status", "text"), ("Reservations", "number"), ("Guests", "number")], [[name, n, found[1][name]] for name, n in found[0].most_common()])


# ---------------------------------------------------------------- inventory


@report("stock", "Inventory", "Current stock and low stock")
def stock(since, until):
    rows = [
        [
            i.name,
            i.group,
            i.unit,
            i.on_hand,
            i.lowest or 0,
            i.fill_to,
            "Low" if i.low_since else "OK",
            i.cost and round(i.cost),
            round(max(i.on_hand, 0) * (i.cost or 0)),
        ]
        for i in Item.objects.filter(is_active=True)
    ]
    rows.sort(key=lambda row: row[6] != "Low")
    head = [
        ("Item", "text"), ("Category", "text"), ("Unit", "text"), ("In stock", "amount"), ("Reorder level", "amount"), ("Par level", "amount"), ("Status", "text"), ("Average cost", "money"),
        ("Stock value", "money"),
    ]  # fmt: skip
    foot = total_of(rows, 8, width=9)
    foot[6] = f"{sum(row[6] == 'Low' for row in rows)} low"
    return Table(head, rows, foot)


MOVES = {
    K.DELIVERY: "Receipt", K.SALE: "Consumption", K.USED: "Production use", K.MADE: "Production", K.WASTE: "Waste", K.CORRECTION: "Adjustment", K.COUNT: "Stock count",
    K.BACK: "Put back", K.RETURN: "Purchase return", K.OPENING: "Opening",
}  # fmt: skip


@report("moves", "Inventory", "Stock movements")
def moves(since, until):
    rows = [
        [
            m.day,
            m.item.name,
            MOVES[m.kind],
            m.amount,
            m.item.unit,
            None if m.value is None else round(m.value),
            "Sale" if m.order_line_id else m.why,
            m.by.full_name if m.by else ONLINE,
        ]
        for m in every_row(Move.objects.filter(kind__in=MOVES, **between(since, until)).select_related("item", "by").order_by("id"))
    ]
    return Table(
        [
            ("Date", "day"),
            ("Item", "text"),
            ("Type", "text"),
            ("Quantity", "amount"),
            ("Unit", "text"),
            ("Value", "money"),
            ("Reference", "text"),
            ("By", "text"),
        ],
        rows,
    )


@report("waste", "Inventory", "Waste")
def wasted(since, until):
    why = defaultdict(lambda: [0, 0])
    lost = {(m.entry_id, m.item_id): -(m.value or 0) for m in Move.objects.filter(kind=K.WASTE, entry__status="posted", entry__day__range=(since, until))}
    for line in EntryLine.objects.filter(entry__kind="waste", entry__status="posted", entry__day__range=(since, until)).select_related("entry"):
        row = why[Entry.Why(line.why or line.entry.why).label]
        row[0] += 1
        row[1] += lost.pop((line.entry_id, line.item_id), 0)
    rows = [[name, n, round(cost)] for name, (n, cost) in sorted(why.items(), key=lambda pair: -pair[1][1])]
    return Table([("Reason", "text"), ("Entries", "number"), ("Cost", "money")], rows)


@report("value", "Inventory", "Inventory valuation")
def value(since, until):
    rows = [
        [i.name, i.unit, i.on_hand, i.cost and round(i.cost), round(i.on_hand * (i.cost or 0))] for i in Item.objects.filter(Q(is_active=True) | ~Q(on_hand=0))
    ]
    return Table(
        [("Ingredient", "text"), ("Unit", "text"), ("In stock", "amount"), ("Cost per unit", "money"), ("Value", "money")], rows, total_of(rows, 4, width=5)
    )


def widest_first(rows, column):
    """The largest differences first, and what nobody knows at the end."""
    return sorted(rows, key=lambda row: (row[column] is None, -abs(row[column] or 0), row[0]))


@report("production", "Inventory", "Production variance (expected vs actual)")
def production(since, until):
    used = (
        EntryLine.objects.filter(is_made=False, entry__kind="production", entry__status="posted", entry__day__range=(since, until))
        .values("item__name", "item__unit")
        .order_by("item__name")
    )
    rows = []
    for row in used.annotate(actual=Sum("amount"), planned=Sum("expected"), n=Count("id"), known=Count("expected")):
        expected = row["planned"] if row["known"] == row["n"] else None
        more = None if expected is None else row["actual"] - expected
        rows.append(
            [
                row["item__name"],
                row["item__unit"],
                expected,
                row["actual"],
                more,
                percent_of(more, expected) if expected else None,
                row["n"],
                row["n"] - row["known"],
            ]
        )
    head = [
        ("Ingredient", "text"), ("Unit", "text"), ("Expected qty", "amount"), ("Actual qty", "amount"), ("Variance", "amount"), ("Variance %", "percent"), ("Vouchers", "number"),
        ("Vouchers without expected qty", "number"),
    ]  # fmt: skip
    return Table(head, widest_first(rows, 4))


def by_recipes(sales):
    """{item id: [what the sold dishes take of it, on how many order lines]}, down to what is bought: something made here counts as what it is made of."""
    recipes = {r.item_id: r for r in Recipe.objects.filter(item__isnull=False).prefetch_related("lines")}
    found = defaultdict(lambda: [Decimal(0), 0])

    def add(item_id, amount, lines):
        recipe = recipes.get(item_id)
        for part in recipe.lines.all() if recipe else []:  # recipes never go in a circle
            add(part.item_id, amount * part.amount / recipe.makes, lines)
        if not recipe:
            found[item_id][0] += amount
            found[item_id][1] += lines

    for row in sales.filter(kind__in=(K.SALE, K.BACK)).values("item").order_by().annotate(sum=-Sum("amount"), lines=Count("order_line", distinct=True)):
        add(row["item"], row["sum"], row["lines"])
    return found


@report("recipes", "Inventory", "Sales vs actual ingredient usage")
def against_recipes(since, until):
    found = Move.objects.filter(**between(since, until))
    theory = by_recipes(found)
    bought = Item.objects.exclude(pk__in=Recipe.objects.filter(item__isnull=False).values("item"))
    really = dict(found.filter(kind__in=(K.SALE, K.BACK, K.USED), item__in=bought).values_list("item").order_by().annotate(sum=-Sum("amount")))
    rows = []
    for item in Item.objects.filter(pk__in={*theory, *really}):
        (expected, lines), actual = theory[item.id], really.get(item.id, Decimal(0))
        rows.append([item.name, item.unit, expected, actual, actual - expected, percent_of(actual - expected, expected) if expected else None, lines])
    head = [
        ("Ingredient", "text"), ("Unit", "text"), ("Theoretical (from sales)", "amount"), ("Actual (stock ledger)", "amount"), ("Variance", "amount"), ("Variance %", "percent"),
        ("Order lines", "number"),
    ]  # fmt: skip
    return Table(head, widest_first(rows, 4))


@report("counts", "Inventory", "Usage between stock counts (actual vs theoretical)")
def between_counts(since, until):
    counts = Entry.objects.filter(kind="count", status="posted").order_by("-posted_at")
    first = counts.filter(day__lte=since).first()
    if not first:
        raise Problem(422, "no_count", "No stock count on or before the start date. Take a physical count first, or start the period on a count date.")
    last = counts.filter(day__lte=until, posted_at__gt=first.posted_at).first()
    if not last:
        raise Problem(422, "no_count", "No later stock count by the end date. Take a physical count, or widen the period to include the next count.")
    counted = [dict(count.lines.values_list("item").annotate(sum=Sum("amount"))) for count in (first, last)]
    steps = Move.objects.filter(at__gt=first.posted_at, at__lte=last.posted_at)
    part = lambda *kinds: Sum("amount", filter=Q(kind__in=kinds), default=0)  # noqa: E731
    booked = {
        row["item"]: row
        for row in steps.exclude(kind=K.MOVE)
        .values("item")
        .order_by()
        .annotate(
            plus=part(K.DELIVERY, K.MADE, K.CORRECTION, K.OPENING),
            back=-part(K.RETURN),
            used=-part(K.SALE, K.BACK, K.USED),
            waste=-part(K.WASTE),
            counts=part(K.COUNT),
        )
    }
    theory, rows = by_recipes(steps), []
    for item in Item.objects.filter(pk__in={*counted[0], *counted[1], *theory, *booked}):
        before, after = (count.get(item.id) for count in counted)
        moved, expected = booked.get(item.id) or defaultdict(Decimal), theory[item.id][0]
        # Without a count at both ends nobody knows what is gone.
        gone = None if before is None or after is None else before + moved["plus"] - moved["back"] - after
        more = None if gone is None else gone - expected
        rows.append(
            [
                item.name,
                item.unit,
                before,
                moved["plus"],
                moved["back"],
                after,
                gone,
                expected,
                moved["used"],
                moved["waste"],
                moved["counts"],
                more,
                percent_of(more, expected) if expected and more is not None else None,
            ]
        )
    names = (
        "Opening counted", "Received", "Sent back", "Closing counted", "Actual usage", "Theoretical (from sales)", "Book usage (ledger)", "Waste recorded", "Count corrections", "Variance",
    )  # fmt: skip
    head = [("Ingredient", "text"), ("Unit", "text"), *((name, "amount") for name in names), ("Variance %", "percent")]
    sold = Sold.objects.filter(line__in=OrderLine.objects.filter(order__bills__payments__at__range=(first.posted_at, last.posted_at)).values("id"))
    foot = ["Sales lines between counts", str(sold.count()), "without usable recipe", str(sold.filter(way__in=("", "none")).count()), *[None] * 9]
    return Table(head, widest_first(rows, 11), foot)


# ---------------------------------------------------------------- staff


@report("attendance", "Staff", "Attendance", "plan_staff")
def attendance(since, until):
    rows = [
        [
            s.day, s.person.full_name, s.person.get_role_display(), clock(s.started_at), clock(s.ended_at) if s.ended_at else "On duty", round(s.paused / 60),
            round(s.seconds / 3600, 2) if s.ended_at else None,
        ]
        for s in every_row(Stint.objects.filter(**between(since, until)).select_related("person").order_by("started_at"))
    ]  # fmt: skip
    head = [("Date", "day"), ("Staff", "text"), ("Role", "text"), ("Clock in", "text"), ("Clock out", "text"), ("Break (min)", "number"), ("Hours", "number")]
    foot = total_of(rows, 6, width=7, says=f"{len({row[1] for row in rows})} people")
    foot[6] = round(foot[6], 2)
    return Table(head, rows, foot)


def by_seller(since, until, *who):
    """[(name, orders, sales, tips)] by the first of these people an order names, best first."""
    found = defaultdict(lambda: [0, 0, 0])
    for person, sale, tips in (
        paid_bills(since, until).annotate(who_sold=Coalesce(*(f"order__{field}" for field in who))).values_list("who_sold", "total", "tips")
    ):
        for i, one in enumerate((1, sale, tips)):
            found[person][i] += one
    names = {person.id: person.full_name for person in Staff.objects.filter(pk__in=filter(None, found))}
    return sorted(([names.get(person, ONLINE), *sums] for person, sums in found.items()), key=lambda row: (-row[2], row[0]))


@report("sellers", "Staff", "Staff sales")
def sellers(since, until):
    return Table([("Staff", "text"), ("Orders", "number"), ("Sales", "money"), ("Tips", "money")], by_seller(since, until, "opened_by", "waiter"))


# ---------------------------------------------------------------- GST

UNTAXED = {Supply.OUTSIDE: "Non-GST supply", Supply.EXEMPT: "Exempt supply", Supply.NIL: "Nil-rated supply", Supply.APP: "GST paid by the delivery app"}


def supply_name(supply, rate, charges):
    """How a line of a bill is named in the GST reports. `charges`: the restaurant had a GST number for charging it that day."""
    return UNTAXED.get(supply) or (f"GST {rate.normalize():f}%" if rate else "Taxable at 0%" if charges else NO_GST)


NO_GST = "No GST charged"
REGISTERED = "regular"


def gst_parts(since, until):
    """{(name, rate, code): [quantity, taxable value, CGST, SGST, IGST]} of settled bills, less what was credited in these days."""
    parts = defaultdict(lambda: [0, 0, 0, 0, 0])
    groups = defaultdict(list)
    sold = sold_lines(since, until).values("bill__seller__gst_status", "gst_rate", "supply", "hsn")
    for row in sold.annotate(count=Sum("quantity"), sale=Sum("taxable")).order_by("hsn", "supply"):
        charges = row["bill__seller__gst_status"] == REGISTERED
        key = supply_name(row["supply"], row["gst_rate"], charges), row["gst_rate"], row["hsn"]
        groups[charges, row["gst_rate"]].append((key, row["sale"]))
        parts[key][0] += row["count"]
        parts[key][1] += row["sale"]
    # GST is worked out per rate on each bill. Its sum is shared over the lines, so every table ends in the same figure.
    taxes = BillTax.objects.filter(bill__in=settled_bills(since, until).values("id")).values("bill__seller__gst_status", "rate").order_by()
    for row in taxes.annotate(c=Sum("cgst"), s=Sum("sgst"), i=Sum("igst")):
        spread(parts, groups[row["bill__seller__gst_status"] == REGISTERED, row["rate"]], [row["c"], row["s"], row["i"]], 2)
    for refund in Refund.objects.filter(lowers_bill=True, **between(since, until)).select_related("bill").prefetch_related("bill__taxes", "bill__lines"):
        charges = refund.bill.seller.get("gst_status") == REGISTERED
        lines = [((supply_name(line.supply, line.gst_rate, charges), line.gst_rate, line.hsn), line.taxable) for line in refund.bill.lines.all()]
        for rate, *sums in credited_taxes(refund) or [(None, refund.taxable, 0, 0, 0)]:
            spread(parts, [line for line in lines if line[0][1] == rate] or lines, [-value for value in sums], 1)
    return parts


def spread(parts, group, sums, at):
    """Adds each sum to the parts of a group, in proportion to their sales."""
    for n, whole in enumerate(sums):
        if whole:
            for (key, _), one in zip(group, share(abs(whole), [sale or 1 for _, sale in group]), strict=True):
                parts[key][at + n] += one if whole > 0 else -one


def gst_rows(since, until, by):
    """The parts added up by a key: [key, quantity, taxable, CGST, SGST, IGST, GST, total]."""
    found = defaultdict(lambda: [0, 0, 0, 0, 0])
    for key, sums in gst_parts(since, until).items():
        for i, one in enumerate(sums):
            found[by(key)][i] += one
    return [[key, *sums, sum(sums[2:]), sum(sums[1:])] for key, sums in found.items()]


TAX = [("Taxable value", "money"), ("CGST", "money"), ("SGST", "money"), ("IGST", "money"), ("Total GST", "money"), ("Total", "money")]


@report("gst", "GST", "GST summary by rate")
def gst(since, until):
    bills = defaultdict(set)
    for bill, status, supply, rate in sold_lines(since, until).values_list("bill", "bill__seller__gst_status", "supply", "gst_rate").distinct():
        bills[supply_name(supply, rate, status == REGISTERED)].add(bill)
    found = sorted(gst_rows(since, until, lambda key: key[:2]), key=lambda row: (-row[0][1], row[0][0]))
    rows = [[name, rate, len(bills[name]), *sums] for (name, rate), _, *sums in found]
    foot = total_of(rows, 3, 4, 5, 6, 7, 8, width=9)
    foot[2] = settled_bills(since, until).count()
    return Table([("Supply", "text"), ("Rate %", "number"), ("Bills", "number"), *TAX], rows, foot)


DOCUMENTS = {"regular": "Tax invoice", "composition": "Bill of supply"}


@report("invoices", "GST", "GST register (bill by bill)", "see_profit")
def invoices(since, until):
    found = every_row(paid_bills(since, until).order_by("settled_at", "id"))
    back = defaultdict(lambda: [0, 0, 0, 0, 0])
    for refund in (
        Refund.objects.filter(lowers_bill=True, bill__in=settled_bills(since, until).values("id"), **between(since, until))
        .select_related("bill")
        .prefetch_related("bill__taxes")
    ):
        for _, *sums in credited_taxes(refund) or [(None, refund.taxable, 0, 0, 0)]:
            for i, one in enumerate(sums):
                back[refund.bill_id][i] += one
        back[refund.bill_id][4] += refund.amount
    rows = []
    for b in found:
        taxable, cgst, sgst, igst, amount = back[b.id]
        untaxed = not b.tax and b.seller.get("gst_status") != REGISTERED
        rows.append(
            [
                b.paid_on or b.day, b.number, DOCUMENTS.get(b.seller.get("gst_status"), "Bill"), b.customer_gstin, b.seller.get("state", ""), "" if untaxed else "Inter-state" if b.igst else "Intra-state",
                0 if untaxed else b.taxable - taxable, b.cgst - cgst, b.sgst - sgst, b.igst - igst, b.total - amount, amount, "Voided" if b.cancelled_at else "Paid",
            ]
        )  # fmt: skip
    head = [
        ("Date", "day"), ("Bill no.", "text"), ("Document", "text"), ("Buyer GSTIN", "text"), ("Place of supply", "text"), ("Supply", "text"), ("Taxable value", "money"), ("CGST", "money"),
        ("SGST", "money"), ("IGST", "money"), ("Total", "money"), ("Refunded", "money"), ("Status", "text"),
    ]  # fmt: skip
    return Table(head, rows, total_of(rows, 6, 7, 8, 9, 10, 11, width=13, says=f"{len(rows)} bills"), [b.order_id for b in found])


@report("codes", "GST", "GST by HSN/SAC", "see_profit")
def codes(since, until):
    found = sorted(gst_rows(since, until, lambda key: (key[2], key[1])), key=lambda row: row[0])
    return Table(
        [("HSN/SAC", "text"), ("Rate %", "number"), ("Quantity", "number"), *TAX],
        [[code or "Not set", rate, count, *sums] for (code, rate), count, *sums in found],
    )
