"""Every report by name: who may see it, and how it is made.

A report is a function of two days. Money figures come from money.reports and books.reports, so no report can disagree with the first page.
"""

from collections import defaultdict
from datetime import timedelta
from typing import Callable, NamedTuple

from django.db.models import Avg, Count, F, Max, Min, Q, Sum
from django.db.models.functions import ExtractHour, ExtractIsoWeekDay, TruncDate

from books.models import Expense
from books.reports import profit, spent
from money.bills import with_due
from guests.models import Customer
from money.maths import share
from money.models import NOT_MONEY, Bill, BillLine, Deposit, Discount, Method, Payment, Refund, Shift
from money.reports import buckets, cancelled_bills, discounts, figures, gst_by_rate, orders, refund_rows
from money.till import total
from people.access import Problem
from regulars.ledger import owed_to_guests
from regulars.models import GiftCard
from regulars.models import Move as Balance
from restaurant.sheets import every_row
from service.kitchen import report as kitchen_report
from service.models import Booking, Dish, Order, OrderLine, Supply
from staffing.models import PayLine
from staffing.times import LATE_FROM, attendance, facts
from stock.models import Entry, Invoice, Item, Move
from stock.reports import food_cost, percent_of, production, stock_report, waste

from .tables import Cell, Made, Table


class Report(NamedTuple):
    code: str
    group: str
    name: str
    help: str
    sees: tuple  # any one of these permissions
    make: Callable


REPORTS = {}


def report(code, group, name, help, *sees):
    def keep(make):
        REPORTS[code] = Report(code, group, name, help, sees or ("see_sales",), make)
        return make

    return keep


def may_see(user, found):
    return any(user.can(code) for code in found.sees)


def named(code, user):
    """The report, for someone who may see it. Anything else does not exist for them."""
    found = REPORTS.get(code)
    if not found or not may_see(user, found):
        raise Problem(404, "not_found", "That was not found.")
    return found


def between(since, until):
    return {"day__range": (since, until)}


def link(bill):
    return {"id": bill.id, "number": bill.number}


def added(rows, width, start=1):
    """The last line of a table: the sums of its columns, from `start` on."""
    return ["Total", *[None] * (start - 1), *(sum(row[i] or 0 for row in rows) for i in range(start, width))]


# ---------------------------------------------------------------- sales


@report("summary", "Sales", "Compared with before", "The main figures of the period next to the same number of days before it.")
def summary(since, until):
    length = until - since + timedelta(days=1)

    def of(since, until):
        money, done, food = figures(since, until), orders(since, until), food_cost(since, until)
        return [
            ("Revenue", "money", money["revenue"]), ("Bills", "number", money["bills"]), ("Average bill", "money", money["average_bill"]),
            ("Orders completed", "number", done["closed"]), ("Orders cancelled", "number", done["cancelled"]), ("Guests at the tables", "number", done["guests"] or 0),
            ("Dishes cancelled", "number", done["cancelled_dishes"]), ("Kitchen time per dish", "minutes", done["kitchen_minutes"]),
            ("Discounts", "money", money["sold"]["discount"]), ("Refunds", "money", money["refunds"]["amount"]),
            ("Food cost", "money", food["cost"]), ("Food cost of the revenue", "percent", food["share"]), ("Waste", "money", food["waste"]),
            ("Expenses", "money", spent(since, until)["total"]), ("Tips", "money", money["tips"]),
        ]  # fmt: skip

    now, before = of(since, until), of(since - length, since - timedelta(days=1))
    rows = []
    for (name, kind, value), (_, _, old) in zip(now, before, strict=True):
        change = percent_of(value - old, abs(old)) if old and value is not None else None
        rows.append([name, Cell(kind, value), Cell(kind, old), change])
    head = [("What", "text"), (f"{since:%d %b} to {until:%d %b}", "any"), (f"{since - length:%d %b} to {since - timedelta(days=1):%d %b}", "any"), ("Change", "percent")]
    return Made([], [Table("The period in short", head, rows)])


@report("days", "Sales", "Day by day", "Bills, revenue, GST and money received for each day.")
def per_day(since, until):
    rows = [[row["from"], row["bills"], row["revenue"], row["gst"], row["collected"]] for row in buckets(since, until, "day")]
    total = figures(since, until)
    head = [("Day", "day"), ("Bills", "number"), ("Revenue", "money"), ("GST", "money"), ("Received", "money")]
    top = [("Revenue", "money", total["revenue"]), ("Bills", "number", total["bills"]), ("Average bill", "money", total["average_bill"])]
    return Made(top, [Table("Days", head, rows, added(rows, 5), (0, 2))])


def sold_lines(since, until):
    return BillLine.objects.filter(bill__status="issued", bill__day__range=(since, until)).order_by()


@report("categories", "Sales", "By category", "What each part of the menu brings in.")
def categories(since, until):
    found = sold_lines(since, until).values("dish__category__name").annotate(count=Sum("quantity"), menu=Sum("amount"), sale=Sum("taxable")).order_by("-sale")
    whole = sum(row["sale"] for row in found)
    rows = [[row["dish__category__name"] or "Older bills", row["count"], row["menu"], row["menu"] - row["sale"], row["sale"], percent_of(row["sale"], whole)] for row in found]
    back = figures(since, until)["credit_notes"]["taxable"]
    head = [("Category", "text"), ("Sold", "number"), ("Menu price", "money"), ("Discounts", "money"), ("Sales", "money"), ("Share", "percent")]
    top = [("Sales", "money", whole), ("Refunds, which belong to no category", "money", -back), ("Revenue", "money", whole - back)]
    return Made(top, [Table("Categories", head, rows, [*added(rows, 5), None])])


@report("dishes", "Sales", "Dishes", "What sells most, and what hardly sells.")
def dishes(since, until):
    found = sold_lines(since, until).values("dish", "name").annotate(count=Sum("quantity"), menu=Sum("amount"), sale=Sum("taxable")).order_by("-count", "name")
    whole, sold = sum(row["sale"] for row in found), defaultdict(int)
    for row in found:
        sold[row["dish"]] += row["count"]
    rows = [[row["name"], row["count"], row["menu"], row["sale"], percent_of(row["sale"], whole)] for row in found]
    menu = Dish.objects.filter(is_active=True, category__is_active=True).select_related("category")
    least = sorted(menu, key=lambda dish: (sold[dish.id], dish.name))[: max(1, min(20, len(menu) // 4))]
    head = [("Dish", "text"), ("Sold", "number"), ("Menu price", "money"), ("After discounts", "money"), ("Share", "percent")]
    return Made(
        [("Different dishes sold", "number", len({row["dish"] or row["name"] for row in found})), ("Dishes on the menu never sold", "number", sum(not sold[dish.id] for dish in menu))],
        [
            Table("Sold most", head, rows, [*added(rows, 4), None]),
            Table("Hardly sells", [("Dish", "text"), ("Category", "text"), ("Sold", "number"), ("Price now", "money")], [[d.name, d.category.name, sold[d.id], d.price] for d in least]),
        ],
        "Hardly sells: the quarter of today's menu that sold least, at most 20 dishes.",
    )


WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


@report("hours", "Sales", "Busiest hours", "When guests order, by hour and by day of the week.")
def hours(since, until):
    found = Order.objects.filter(**between(since, until)).exclude(status="cancelled").order_by()
    ordered = OrderLine.objects.filter(order__in=found, part_of=None).exclude(status="cancelled").order_by()
    amount = Sum(F("unit_price") * F("quantity"))

    def by(part, field):
        rows = {row["at"]: [row["n"], row["guests"] or 0, 0] for row in found.annotate(at=part(field)).values("at").annotate(n=Count("id"), guests=Sum("guests"))}
        for row in ordered.annotate(at=part(f"order__{field}")).values("at").annotate(sum=amount):
            rows[row["at"]][2] = row["sum"]
        return rows

    clock, week = by(ExtractHour, "opened_at"), by(ExtractIsoWeekDay, "day")
    # From the first busy hour round the clock, because a late evening ends after midnight.
    first = min((h for h in clock if h >= 5), default=min(clock, default=0))
    order = [h % 24 for h in range(first, first + 24)]
    last = max((i for i, h in enumerate(order) if h in clock), default=-1)
    rows = [[f"{h:02d}:00", *clock.get(h, [0, 0, 0])] for h in order[: last + 1]]
    count = defaultdict(int)
    for n in range((until - since).days + 1):
        count[(since + timedelta(days=n)).isoweekday()] += 1
    days = [[WEEK[d - 1], count[d], *(row := week.get(d, [0, 0, 0])), round(row[0] / count[d], 1), round(row[2] / count[d])] for d in range(1, 8) if count[d]]
    best = max(rows, key=lambda row: row[1], default=None)
    top = [("Busiest hour", "text", f"{best[0]}, {best[1]} orders" if best else "–"), ("Busiest day", "text", max(days, key=lambda row: row[5])[0] if best else "–")]
    head = [("Orders", "number"), ("Guests", "number"), ("Ordered for", "money")]
    return Made(
        top,
        [
            Table("By hour", [("From", "text"), *head], rows, added(rows, 4) if rows else None, (0, 1)),
            Table("By day of the week", [("Day", "text"), ("Days", "number"), *head, ("Orders a day", "amount"), ("Ordered a day", "money")], days, None, (0, 5)),
        ],
        "Counted when an order is opened, at menu prices.",
    )


@report("margins", "Sales", "Food cost and margin", "What each dish costs to make, and what is left of its price.")
def margins(since, until):
    found = food_cost(since, until)
    rows = [[row["dish"], row["sold"], row["sales"], row["cost"], row["share"], row["margin"]] for row in found["dishes"]]
    head = [("Dish", "text"), ("Sold", "number"), ("Menu price", "money"), ("Ingredients", "money"), ("Food cost", "percent"), ("Margin", "money")]
    note = f"Nobody knows yet what these cost to make: {', '.join(found['unknown'])}." if found["unknown"] else ""
    top = [("Revenue", "money", found["revenue"]), ("Ingredients", "money", found["cost"]), ("Food cost", "percent", found["share"]), ("Waste on top", "money", found["waste"])]
    return Made(top, [Table("Dishes", head, rows)], note)


WAYS = {"": "Takeaway at the counter", "phone": "Takeaway by phone", "car": "Takeaway picked up by car"}


@report("ways", "Sales", "Dine-in and takeaway", "How guests ordered, and what each way brings in.")
def ways(since, until):
    def group(row):
        if row["order__source"] == "kiosk":
            return "Eat here from the kiosk" if row["order__kind"] == "dine_in" else "Takeaway from the kiosk"
        return "At the table" if row["order__kind"] == "dine_in" else "Takeaway from the website" if row["order__source"] == "website" else WAYS[row["order__way"]]

    parts, found = ("order__kind", "order__source", "order__way"), defaultdict(lambda: [0, 0, 0])
    for row in Bill.objects.filter(status="issued", **between(since, until)).values(*parts).order_by().annotate(n=Count("id"), sale=Sum("taxable"), guests=Sum("order__guests")):
        for i, name in enumerate(("n", "guests", "sale")):
            found[group(row)][i] += row[name] or 0
    names = [f"bill__{part}" for part in parts]
    for row in Refund.objects.filter(lowers_bill=True, **between(since, until)).values(*names).order_by().annotate(sale=Sum("taxable")):
        found[group({part: row[name] for part, name in zip(parts, names, strict=True)})][2] -= row["sale"]
    whole = sum(row[2] for row in found.values())
    rows = [[name, n, guests, sale, round(sale / n) if n else None, percent_of(sale, whole)] for name, (n, guests, sale) in sorted(found.items(), key=lambda pair: -pair[1][2])]
    head = [("How", "text"), ("Bills", "number"), ("Guests", "number"), ("Revenue", "money"), ("Average bill", "money"), ("Share", "percent")]
    return Made([("Revenue", "money", whole)], [Table("Ways to order", head, rows, [*added(rows, 4), None, None])])


@report("tables", "Sales", "Use of the tables", "How often each table is used, for how long, and what it brings in.")
def tables(since, until):
    visits = Order.objects.filter(kind="dine_in", status="closed", split_from=None, table__isnull=False, **between(since, until)).order_by()
    found = visits.values("table", "table__name", "table__seats").annotate(n=Count("id"), guests=Sum("guests"), took=Avg(F("closed_at") - F("opened_at")))
    sold = dict(Bill.objects.filter(status="issued", order__kind="dine_in", **between(since, until)).values_list("order__table").order_by().annotate(sum=Sum("taxable")))
    minutes = lambda took: round(took.total_seconds() / 60) if took is not None else None  # noqa: E731
    rows = [
        [row["table__name"], row["table__seats"], row["n"], row["guests"] or 0, percent_of(row["guests"] or 0, row["n"] * row["table__seats"]), minutes(row["took"]), sold.get(row["table"], 0)]
        for row in sorted(found, key=lambda row: -row["n"])
    ]
    whole = visits.aggregate(took=Avg(F("closed_at") - F("opened_at")), n=Count("id"))
    head = [("Table", "text"), ("Seats", "number"), ("Visits", "number"), ("Guests", "number"), ("Seats taken", "percent"), ("Time per visit", "minutes"), ("Sales", "money")]
    return Made([("Visits", "number", whole["n"]), ("Time per visit", "minutes", minutes(whole["took"]))], [Table("Tables", head, rows)], "Only visits that have ended. Sales are after discounts and before refunds and GST.")


@report("bookings", "Sales", "Bookings", "How many came, did not come or cancelled. Without names.")
def bookings(since, until):
    S = Booking.Status
    state = lambda *which: Count("id", filter=Q(status__in=which))  # noqa: E731
    found = Booking.objects.filter(starts_at__date__range=(since, until)).annotate(on=TruncDate("starts_at")).values("on").order_by("on")
    found = found.annotate(n=Count("id"), people=Sum("guests"), online=Count("id", filter=Q(made_by=None)), came=state(S.SEATED), missed=state(S.NO_SHOW), gone=state(S.CANCELLED, S.DECLINED), ahead=state(S.ASKED, S.CONFIRMED))
    rows = [[row["on"], row["n"], row["people"], row["online"], row["came"], row["missed"], row["gone"], row["ahead"]] for row in found]
    total = added(rows, 8)
    head = [("Day", "day"), ("Bookings", "number"), ("Guests", "number"), ("From the website", "number"), ("Came", "number"), ("Did not come", "number"), ("Cancelled", "number"), ("Still to come", "number")]
    top = [("Bookings", "number", total[1]), ("Came", "percent", percent_of(total[4], total[4] + total[5])), ("Did not come", "number", total[5])]
    return Made(top, [Table("Days", head, rows, total if rows else None)])


# ---------------------------------------------------------------- payments and bills


@report("payments", "Payments", "Ways of paying", "What came in by cash, UPI, card and the rest, in total and for each day.")
def payments(since, until):
    money = figures(since, until)
    used = [m for m in money["methods"] if m["is_money"] and (m["count"] or m["refunded"])]
    others = [[m["name"], m["count"], m["taken"], m["refunded"], m["net"]] for m in money["methods"] if not m["is_money"] and (m["count"] or m["refunded"])]
    rows = [[m["name"], m["count"], m["taken"], m["refunded"], m["net"], m["tips"]] for m in used]
    days = defaultdict(lambda: defaultdict(int))
    for rows_of, sign in ((Payment, 1), (Refund, -1)):
        for row in rows_of.objects.filter(**between(since, until)).exclude(method__in=NOT_MONEY).values("day", "method").order_by().annotate(sum=Sum("amount")):
            days[row["day"]][row["method"]] += sign * row["sum"]
    per_day = [[day, *(got[m["method"]] for m in used), sum(got.values())] for day, got in sorted(days.items())]
    head = [("Paid by", "text"), ("Payments", "number"), ("Taken", "money"), ("Given back", "money"), ("Kept", "money"), ("Tips", "money")]
    return Made(
        [("Received", "money", money["collected"]), ("Still open on bills of these days", "money", money["outstanding"])],
        [
            Table("In total", head, rows, added(rows, 6) if rows else None),
            Table("Each day, after money given back", [("Day", "day"), *((m["name"], "money") for m in used), ("Total", "money")], per_day, added(per_day, len(used) + 2) if per_day else None),
            *([Table("Paid without money", head[:-1], others, added(others, 5))] if others else []),
        ],
    )


def bill_rows(found):
    return [
        [b.day, b.issued_at, link(b), b.order.place, b.issued_by.full_name if b.issued_by else "Guest, online", b.taxable, b.tax, b.total, b.credited, b.received, b.due if b.status == "issued" else 0,
         "Cancelled" if b.status == "cancelled" else "Paid" if not b.due else "Pays later" if b.on_account_at else "Open"]
        for b in every_row(found.select_related("order__table", "issued_by").order_by("id"))
    ]  # fmt: skip


BILL_HEAD = [
    ("Day", "day"), ("Issued", "moment"), ("Bill", "bill"), ("Where", "text"), ("By", "text"), ("Sale", "money"), ("GST", "money"), ("Total", "money"), ("Refunded", "money"),
    ("Received", "money"), ("Open", "money"), ("State", "text"),
]  # fmt: skip


@report("bills", "Payments", "Every bill", "All bills of the period, one line each. Without names.")
def every_bill(since, until):
    rows = bill_rows(with_due(Bill.objects.exclude(status="draft").filter(**between(since, until))))
    good = [row for row in rows if row[11] != "Cancelled"]
    foot = ["Total", *[None] * 4, *(sum(row[i] for row in good) for i in range(5, 11)), None]
    return Made([("Bills", "number", len(good)), ("Cancelled", "number", len(rows) - len(good))], [Table("Bills", BILL_HEAD, rows, foot)], "The total leaves cancelled bills out.")


@report("unpaid", "Payments", "Unpaid bills", "Bills of the period on which money is still open.")
def unpaid(since, until):
    rows = bill_rows(with_due(Bill.objects.filter(status="issued", **between(since, until))).filter(due__gt=0))
    foot = ["Total", *[None] * 4, *(sum(row[i] for row in rows) for i in range(5, 11)), None]
    return Made([("Bills", "number", len(rows)), ("Still open", "money", foot[10])], [Table("Unpaid bills", BILL_HEAD, rows, foot if rows else None)])


@report("discounts", "Payments", "Discounts", "Who gave them, why, and on which bill.")
def all_discounts(since, until):
    found = discounts(since, until, most=None)
    of = lambda key: [[row["name"], row["amount"]] for row in found[key]]  # noqa: E731
    rows = [[row["day"], {"id": row["bill_id"], "number": row["bill"]}, row["by"], row["reason"], row["approved_by"] or "Within the limit", row["amount"]] for row in found["rows"]]
    head = [("Day", "day"), ("Bill", "bill"), ("Given by", "text"), ("Reason", "text"), ("Approved by", "text"), ("Amount", "money")]
    return Made(
        [("Discounts", "money", found["total"])],
        [Table("By person", [("Given by", "text"), ("Amount", "money")], of("by_cashier")), Table("By reason", [("Reason", "text"), ("Amount", "money")], of("by_reason")), Table("Each discount", head, rows)],
    )


@report("rewards", "Payments", "Vouchers, points and gift cards", "How often each offer was used and what it cost, and what guests still have here.")
def rewards(since, until):
    given = Discount.objects.filter(removed_at=None, taken_off__gt=0, bill__status="issued", bill__day__range=(since, until)).order_by()
    offers = [
        [kind, row[name], row["n"], row["off"]]
        for kind, name in (("Voucher", "voucher__code"), ("Happy hour", "happy_hour__name"))
        for row in given.exclude(**{name: None}).values(name).annotate(n=Count("id"), off=Sum("taken_off")).order_by("-off")
    ]
    moves = {(m["what"], m["why"]): m["sum"] for m in Balance.objects.filter(**between(since, until)).values("what", "why").order_by().annotate(sum=Sum("change"))}
    points = [[why.label, moves["points", why]] for why in Balance.Why if moves.get(("points", why)) and why != "joined"]
    cards = GiftCard.objects.filter(**between(since, until)).values("paid_by").order_by().annotate(n=Count("id"), sum=Sum("value"))
    sold = [[Method(row["paid_by"]).label if row["paid_by"] else "A present", row["n"], row["sum"]] for row in cards]
    left, used = owed_to_guests(until), lambda what: -moves.get((what, "used"), 0)
    return Made(
        [
            ("Taken off by offers", "money", sum(row[3] for row in offers)), ("Paid with gift cards", "money", used("card")), ("Paid with store credit", "money", used("credit")),
            ("Left on gift cards", "money", left.get("card", 0)), ("Left as store credit", "money", left.get("credit", 0)),
        ],
        [
            Table("Vouchers and happy hours", [("Kind", "text"), ("Name", "text"), ("Bills", "number"), ("Taken off", "money")], offers),
            Table("Points", [("What", "text"), ("Points", "number")], points),
            Table("New gift cards", [("Paid by", "text"), ("Cards", "number"), ("Value", "money")], sold),
        ],
        "Points and gift cards are not money that came in with a bill. A gift card is money when it is sold.",
    )  # fmt: skip


@report("deposits", "Payments", "Booking deposits", "What guests left ahead for bookings, and what is still held.")
def booking_deposits(since, until):
    rows = Deposit.objects.filter(**between(since, until)).select_related("booking", "payment__bill", "refund__bill", "by").order_by("day", "id")
    of = lambda why: abs(sum(row.change for row in rows if row.why == why))  # noqa: E731
    bill = lambda row: (row.payment or row.refund).bill if row.payment or row.refund else None  # noqa: E731
    lines = [
        [
            row.day, f"Booking {row.booking_id}", row.get_why_display(), Method(row.method).label if row.method else "",
            {"id": bill(row).id, "number": bill(row).number} if bill(row) else None, row.by.full_name if row.by else "", row.change,
        ]
        for row in rows
    ]  # fmt: skip
    head = [("Day", "day"), ("For", "text"), ("What", "text"), ("Way", "text"), ("Bill", "bill"), ("By", "text"), ("Amount", "money")]
    return Made(
        [("Received", "money", of("in")), ("Used on bills", "money", of("used") - of("back")), ("Given back", "money", of("returned")),
         ("Held at the end", "money", total(Deposit.objects.filter(day__lte=until), "change"))],
        [Table("Every change", head, lines)],
        "A deposit is not revenue. It counts as a payment without money on the bill that uses it.",
    )  # fmt: skip


@report("customers", "Sales", "Customers", "Who came most, and how many were new. Only for people who look after customers.", "see_customers")
def customers(since, until):
    bills = with_due(Bill.objects.filter(status="issued", **between(since, until)))
    people, unknown = {}, [0, 0]
    for who, order, total, credited in bills.values_list("order__customer", "order", "total", "credited"):
        if who is None:
            unknown[0], unknown[1] = unknown[0] + 1, unknown[1] + total - credited
            continue
        one = people.setdefault(who, {"orders": set(), "spent": 0})
        one["orders"].add(order)
        one["spent"] += total - credited
    first = dict(Order.objects.filter(customer__in=people, is_paid=True).values_list("customer").order_by().annotate(day=Min("day")))
    names = {c.id: c for c in Customer.objects.filter(pk__in=people)}
    is_new = lambda who: first.get(who, since) >= since  # noqa: E731
    rows = sorted(([names[who].name, names[who].phone, "New" if is_new(who) else "Came back", len(one["orders"]), one["spent"]] for who, one in people.items()), key=lambda row: (-row[4], row[0]))
    sides = [[label, sum(row[2] == label for row in rows), sum(row[3] for row in rows if row[2] == label), sum(row[4] for row in rows if row[2] == label)] for label in ("New", "Came back")]
    return Made(
        [("Customers", "number", len(rows)), ("New", "number", sides[0][1]), ("Came back", "number", sides[1][1])],
        [
            Table("Best customers", [("Name", "text"), ("Phone", "text"), ("New or not", "text"), ("Bills", "number"), ("Spent", "money")], rows),
            Table("New and returning", [("Guests", "text"), ("People", "number"), ("Bills", "number"), ("Spent", "money")], [*sides, ["Not known by name", None, *unknown]]),
        ],
        "Spent is what the bills came to with GST, less credit notes. New means that the first paid order was in these days.",
    )


@report("refunds", "Payments", "Refunds and cancelled bills", "Money given back, credit notes, and bills that were cancelled.")
def refunds(since, until):
    back, gone = refund_rows(Refund.objects.filter(**between(since, until))), cancelled_bills(since, until)
    rows = [
        [r["day"], {"id": r["bill_id"], "number": r["bill"]}, "Refund" if r["lowers_bill"] else "Payment undone", r["credit_note"], Method(r["method"]).label, r["reason"], r["by"], r["approved_by"] or "Within the limit", r["amount"]]
        for r in back
    ]
    head = [("Day", "day"), ("Bill", "bill"), ("What", "text"), ("Credit note", "text"), ("Way", "text"), ("Reason", "text"), ("By", "text"), ("Approved by", "text"), ("Amount", "money")]
    lost = [[b["day"], {"id": b["id"], "number": b["number"]}, b["reason"], b["by"], b["total"]] for b in gone]
    return Made(
        [("Given back", "money", sum(r["amount"] for r in back)), ("Bills cancelled", "number", len(gone))],
        [
            Table("Money given back", head, rows, ["Total", *[None] * 7, sum(row[8] for row in rows)] if rows else None),
            Table("Cancelled bills", [("Day", "day"), ("Bill", "bill"), ("Reason", "text"), ("Cancelled by", "text"), ("Amount", "money")], lost, ["Total", None, None, None, sum(row[4] for row in lost)] if lost else None),
        ],
    )


@report("tills", "Payments", "Till counts", "What was counted, what should have been there, and who approved it.")
def tills(since, until):
    rows, differences = [], []
    for shift in Shift.objects.filter(**between(since, until)).select_related("cashier").prefetch_related("counts__reviewed_by").order_by("id"):
        counts = sorted(shift.counts.all(), key=lambda count: count.id)
        last = counts[-1] if counts else None
        if last:
            differences.append(last.difference)
        rows.append(
            [shift.day, shift.cashier.full_name, shift.opening_cash, *((last.expected, last.counted, last.difference) if last else (None, None, None)), len(counts),
             shift.get_status_display(), last.reviewed_by.full_name if last and last.reviewed_by else "", " / ".join(filter(None, (last.note, last.review_note))) if last else ""]
        )  # fmt: skip
    head = [("Day", "day"), ("Cashier", "text"), ("At the start", "money"), ("Should be", "money"), ("Counted", "money"), ("Difference", "money"), ("Counts", "number"), ("State", "text"), ("Approved by", "text"), ("Notes", "text")]
    top = [("Tills", "number", len(rows)), ("Missing", "money", -sum(d for d in differences if d < 0)), ("Too much", "money", sum(d for d in differences if d > 0))]
    return Made(top, [Table("Tills", head, rows)])


@report("expenses", "Payments", "Expenses", "What was spent, by category and one by one. Without goods for the kitchen.")
def expenses(since, until):
    found = spent(since, until)
    rows = [
        [e.day, e.category.name, e.note, e.payee, e.receipt, e.get_paid_from_display(), e.by.full_name, e.amount]
        for e in Expense.objects.filter(status="approved", **between(since, until)).select_related("category", "by").order_by("day", "id")
    ]
    head = [("Day", "day"), ("Category", "text"), ("For", "text"), ("Paid to", "text"), ("Receipt", "text"), ("Paid from", "text"), ("By", "text"), ("Amount", "money")]
    parts = [[row["name"], row["count"], row["amount"], percent_of(row["amount"], found["total"])] for row in found["categories"]]
    return Made(
        [("Spent", "money", found["total"]), ("Waiting for approval, not counted", "money", found["waiting"])],
        [
            Table("By category", [("Category", "text"), ("Expenses", "number"), ("Amount", "money"), ("Share", "percent")], parts),
            Table("Each expense", head, rows, ["Total", *[None] * 6, found["total"]] if rows else None),
        ],
    )


# ---------------------------------------------------------------- GST


@report("gst", "GST", "GST in total", "By rate, by HSN or SAC code, and by kind of supply.")
def gst(since, until):
    money, rates = figures(since, until), gst_by_rate(since, until)
    rows = [[f"{float(row['rate']):g}%", row["sale"], row["igst_sum"], row["cgst_sum"], row["sgst_sum"], row["igst_sum"] + row["cgst_sum"] + row["sgst_sum"]] for row in rates]
    # GST is worked out per rate on each bill. Its sum is shared over the codes, so both tables end in the same figure.
    codes = defaultdict(lambda: [0, 0, 0, 0, 0])
    lines = defaultdict(list)
    for row in sold_lines(since, until).values("gst_rate", "hsn").annotate(count=Sum("quantity"), sale=Sum("taxable")).order_by("hsn"):
        lines[f"{float(row['gst_rate']):g}%"].append(row)
    for rate, _, *parts, _ in rows:
        weights = [row["sale"] for row in lines[rate]]
        shared = [share(part, weights) for part in parts]
        for i, row in enumerate(lines[rate]):
            code = codes[row["hsn"], rate]
            code[0] += row["count"]
            code[1] += row["sale"]
            for n in range(3):
                code[2 + n] += shared[n][i]
    by_code = [[hsn or "None", rate, *sums, sum(sums[2:])] for (hsn, rate), sums in sorted(codes.items())]
    kinds = [[Supply(row["supply"]).label, row["sale"]] for row in sold_lines(since, until).values("supply").annotate(sale=Sum("taxable")).order_by("supply")]
    tax = [("IGST", "money"), ("CGST", "money"), ("SGST", "money"), ("GST", "money")]
    charged = money["sold"]["cgst"] + money["sold"]["sgst"] + money["sold"]["igst"]
    return Made(
        [("GST on issued bills", "money", charged), (f"Less {money['credit_notes']['count']} credit notes", "money", -money["credit_notes"]["tax"]), ("GST to report", "money", money["gst"])],
        [
            Table("By rate", [("Rate", "text"), ("Taxable value", "money"), *tax], rows, added(rows, 6) if rows else None),
            Table("By HSN or SAC code", [("Code", "text"), ("Rate", "text"), ("Quantity", "number"), ("Taxable value", "money"), *tax], by_code, ["Total", None, *(sum(row[i] for row in by_code) for i in range(2, 8))] if by_code else None),
            Table("By kind of supply", [("Kind", "text"), ("Value", "money")], kinds, added(kinds, 2) if kinds else None),
        ],
        "A summary of your bills, not a GST return. Ask your accountant before you file. The tables hold issued bills before credit notes.",
    )


@report("invoices", "GST", "Invoice register", "Every invoice and credit note with its GST, for the accountant. Without names of guests.")
def invoices(since, until):
    rows = []
    for b in every_row(Bill.objects.exclude(status="draft").filter(**between(since, until)).order_by("id")):
        rows.append(
            [b.day, link(b), b.customer_gstin, b.seller.get("state", ""), b.taxable, b.igst, b.cgst, b.sgst, b.service_charge, Cell("money", b.rounding), b.total, "Cancelled" if b.status == "cancelled" else ""]
        )
    good = [row for row in rows if not row[11]]
    foot = ["Total", *[None] * 3, *(sum(row[i] for row in good) for i in range(4, 9)), sum(row[9].value for row in good), sum(row[10] for row in good), None]
    head = [("Day", "day"), ("Invoice", "bill"), ("Guest’s GSTIN", "text"), ("Place of supply", "text"), ("Taxable value", "money"), ("IGST", "money"), ("CGST", "money"), ("SGST", "money"), ("Service charge", "money"), ("Rounding", "money"), ("Total", "money"), ("State", "text")]
    notes = [
        [r.day, r.credit_note, link(r.bill), r.bill.customer_gstin, r.taxable, r.tax, r.amount]
        for r in Refund.objects.filter(lowers_bill=True, **between(since, until)).select_related("bill")
    ]
    return Made(
        [("Invoices", "number", len(good)), ("Cancelled", "number", len(rows) - len(good)), ("Credit notes", "number", len(notes))],
        [
            Table("Invoices", head, rows, foot if rows else None),
            Table("Credit notes", [("Day", "day"), ("Credit note", "text"), ("For invoice", "bill"), ("Guest’s GSTIN", "text"), ("Taxable value", "money"), ("GST", "money"), ("Amount", "money")], notes, ["Total", *[None] * 3, *(sum(row[i] for row in notes) for i in (4, 5, 6))] if notes else None),
        ],
        "The total leaves cancelled invoices out. Their numbers stay in the list, so it has no gaps.",
    )


# ---------------------------------------------------------------- stock


@report("stock", "Stock", "Stock and its value", "What there was, what came, what went, and what is there now.")
def stock(since, until):
    found = stock_report(since, until)
    keys = ("opening", "received", "made", "used", "sold", "wasted", "corrected", "closing")
    rows = [[row["item"], row["unit"], *(row[key] for key in keys), row["value"]] for row in found]
    names = ("At the start", "Received", "Made", "Used in the kitchen", "Sold", "Wasted", "Corrected", "At the end")
    return Made([("Value of the stock", "money", sum(row["value"] or 0 for row in found))], [Table("Items", [("Item", "text"), ("Unit", "text"), *((name, "amount") for name in names), ("Value", "money")], rows)])


@report("moves", "Stock", "Every stock move", "Each change of the stock: when, what, why and by whom.")
def moves(since, until):
    rows = [
        [m.at, m.item.name, m.get_kind_display(), m.amount, m.item.unit, m.balance, None if m.value is None else round(m.value), m.why, m.by.full_name if m.by else "Guest, online"]
        for m in every_row(Move.objects.filter(**between(since, until)).select_related("item", "by").order_by("id"))
    ]
    head = [("When", "moment"), ("Item", "text"), ("What", "text"), ("Amount", "amount"), ("Unit", "text"), ("Afterwards", "amount"), ("Value", "money"), ("Why", "text"), ("By", "text")]
    return Made([("Moves", "number", len(rows))], [Table("Moves", head, rows)])


@report("waste", "Stock", "Waste", "What was thrown away, why, and by whom.")
def wasted(since, until):
    found = waste(since, until)
    of = lambda key: [[row["name"], row["cost"]] for row in found[key]]  # noqa: E731
    items = [[row["item"], row["amount"], row["unit"], row["cost"]] for row in found["items"]]
    return Made(
        [("Waste", "money", found["total"]), ("Of the revenue", "percent", percent_of(found["total"], figures(since, until)["revenue"]))],
        [
            Table("By item", [("Item", "text"), ("Amount", "amount"), ("Unit", "text"), ("Cost", "money")], items),
            Table("By reason", [("Reason", "text"), ("Cost", "money")], of("reasons")), Table("By person", [("Person", "text"), ("Cost", "money")], of("people")),
        ],
    )  # fmt: skip


K = Move.Kind


@report("recipes", "Stock", "Use against the recipes", "What the recipes say was used, and what is really gone.")
def against_recipes(since, until):
    part = lambda *kinds: -Sum("amount", filter=Q(kind__in=kinds), default=0)  # noqa: E731
    found = Move.objects.filter(**between(since, until)).values("item", "item__name", "item__unit", "item__cost").order_by("item__name")
    rows, lost = [], 0
    for row in found.annotate(recipe=part(K.SALE, K.BACK, K.USED), bin=part(K.WASTE), gone=part(K.COUNT, K.CORRECTION)):
        if row["recipe"] or row["gone"]:
            value = None if row["item__cost"] is None else round(row["gone"] * row["item__cost"])
            lost += value or 0
            rows.append([row["item__name"], row["item__unit"], row["recipe"], row["recipe"] + row["gone"], row["gone"], percent_of(row["gone"], row["recipe"]), value, row["bin"]])
    head = [("Item", "text"), ("Unit", "text"), ("By the recipes", "amount"), ("Really used", "amount"), ("Difference", "amount"), ("Difference in %", "percent"), ("Cost of it", "money"), ("Waste written down", "amount")]

    counts = defaultdict(list)
    for entry in Entry.objects.filter(kind="count", status="posted", day__lte=until).order_by("-posted_at").prefetch_related("lines"):
        for item in {line.item_id for line in entry.lines.all()}:
            counts[item].append(entry)
    twice = []
    for item in Item.objects.filter(pk__in=counts).order_by("name"):
        if len(counts[item.id]) < 2:
            continue
        last, first = counts[item.id][:2]
        # Everything after the first count was posted, up to the second.
        steps = Move.objects.filter(item=item, at__lte=last.posted_at)
        before = steps.filter(at__lte=first.posted_at).aggregate(n=Sum("amount", default=0))["n"]
        sums = steps.filter(at__gt=first.posted_at).aggregate(
            plus=Sum("amount", filter=Q(kind__in=[K.DELIVERY, K.RETURN, K.MADE]), default=0), recipe=part(K.SALE, K.BACK, K.USED), bin=part(K.WASTE),
            off=Sum("amount", filter=Q(entry=last), default=0), rest=Sum("amount", default=0),
        )  # fmt: skip
        twice.append([item.name, item.unit, first.day, last.day, before, sums["plus"], sums["recipe"], sums["bin"], before + sums["rest"] - sums["off"], before + sums["rest"], sums["off"]])
    names = ("Then in stock", "Came in", "By the recipes", "Waste", "Should be", "Counted", "Difference")
    return Made(
        [("Cost of the differences", "money", lost)],
        [
            Table("In these days", head, rows),
            Table("Between the last two counts", [("Item", "text"), ("Unit", "text"), ("From", "day"), ("Until", "day"), *((name, "amount") for name in names)], twice),
        ],
        "Really used is what the recipes took plus what was missing at counts and corrections. Without counts nobody knows a difference.",
    )


@report("production", "Stock", "Production", "What the kitchen made in advance, and what it took.")
def made_here(since, until):
    found = production(since, until)
    products = [[row["item"], row["unit"], row["planned"], row["good"], row["rejected"], row["yield"], row["failed"]] for row in found["products"]]
    used = [[row["item"], row["unit"], row["expected"], row["used"]] for row in found["ingredients"]]
    return Made(
        [("Batches", "number", found["entries"])],
        [
            Table("Made", [("Item", "text"), ("Unit", "text"), ("Planned", "amount"), ("Good", "amount"), ("Rejected", "amount"), ("Yield", "percent"), ("Failed the check", "number")], products),
            Table("Used for it", [("Item", "text"), ("Unit", "text"), ("By the recipe", "amount"), ("Used", "amount")], used),
        ],
    )


@report("buying", "Stock", "Supplier invoices", "What was bought from whom, and what is still to be paid.")
def buying(since, until):
    rows = [
        [i.day, i.supplier.name, i.number, i.total - i.gst, i.gst, i.total, i.total - (i.paid or 0)]
        for i in Invoice.objects.filter(is_cancelled=False, **between(since, until)).select_related("supplier").annotate(paid=Sum("payments__amount")).order_by("day", "id")
    ]
    per = defaultdict(lambda: [0, 0, 0])
    for row in rows:
        for n, value in enumerate((1, row[5], row[6])):
            per[row[1]][n] += value
    names = [[name, *sums] for name, sums in sorted(per.items(), key=lambda pair: -pair[1][1])]
    head = [("Day", "day"), ("Supplier", "text"), ("Invoice", "text"), ("Goods", "money"), ("GST", "money"), ("Total", "money"), ("To pay", "money")]
    return Made(
        [("Bought", "money", sum(row[5] for row in rows)), ("To pay", "money", sum(row[6] for row in rows))],
        [
            Table("By supplier", [("Supplier", "text"), ("Invoices", "number"), ("Total", "money"), ("To pay", "money")], names, added(names, 4) if names else None),
            Table("Invoices", head, rows, ["Total", None, None, *(sum(row[i] for row in rows) for i in range(3, 7))] if rows else None),
        ],
    )


# ---------------------------------------------------------------- staff


def waiter_figures(since, until, waiter=None):
    """How each waiter's orders went. Also what a waiter sees about themselves."""
    mine = Order.objects.filter(waiter__isnull=False, **between(since, until)).exclude(ended="joined").order_by()
    if waiter:
        mine = mine.filter(waiter=waiter)
    found = mine.values("waiter", "waiter__full_name").annotate(
        orders=Count("id"), completed=Count("id", filter=Q(status="closed")), cancelled=Count("id", filter=Q(status="cancelled")), guests=Sum("guests", filter=~Q(status="cancelled")),
    )  # fmt: skip
    lines = OrderLine.objects.filter(order__in=mine, part_of=None).order_by().values("order__waiter")
    sold = dict(lines.exclude(status="cancelled").annotate(sum=Sum(F("unit_price") * F("quantity"))).values_list("order__waiter", "sum"))
    served = lines.exclude(served_at=None).exclude(ticket__number=None).values("order__waiter", "ticket").annotate(took=Max("served_at") - Min("ticket__sent_at"))
    took, stars = defaultdict(list), {}
    for row in served:
        took[row["order__waiter"]].append(row["took"].total_seconds() / 60)
    for row in mine.filter(ratings__isnull=False).values("waiter").annotate(avg=Avg("ratings__stars"), n=Count("ratings")):
        stars[row["waiter"]] = round(row["avg"], 1), row["n"]
    tipped = Payment.objects.filter(bill__order__waiter__isnull=False, tip__gt=0, **between(since, until)).order_by().values("bill__order__waiter")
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


@report("waiters", "Staff", "Waiters", "Orders, average order, time to the table, cancellations, ratings, tips, and what they sold in an hour of work.")
def waiters(since, until):
    keys = ("name", "orders", "completed", "cancelled_share", "guests", "sales", "average", "minutes", "rating", "ratings", "tips", "hours", "per_hour")
    rows = [[row[key] for key in keys] for row in waiter_figures(since, until)]
    head = [("Waiter", "text"), ("Orders", "number"), ("Completed", "number"), ("Cancelled", "percent"), ("Guests", "number"), ("Ordered for", "money"), ("Average order", "money"), ("From order to table", "minutes"), ("Stars", "number"), ("Ratings", "number"), ("Tips", "money"), ("Hours", "number"), ("An hour", "money")]
    return Made([], [Table("Waiters", head, rows)], "At menu prices, before discounts and GST. From order to table: until the last dish of a ticket is served. Hours are the ones they clocked, without breaks.")


@report("attendance", "Staff", "Attendance", "Days and hours worked, lateness, missed shifts and leave of each person.", "plan_staff")
def attendance_report(since, until):
    keys = ("name", "role", "days", "hours", "planned", "missed", "late", "late_minutes", "on_time", "leave")
    rows = [[row[key] for key in keys] for row in attendance(since, until)]
    head = [("Person", "text"), ("Role", "text"), ("Days", "number"), ("Hours", "number"), ("Shifts planned", "number"), ("Missed", "number"), ("Late", "number"), ("Late by", "minutes"), ("On time", "percent"), ("Days of leave", "number")]
    return Made([], [Table("Attendance", head, rows)], f"Late means {LATE_FROM} minutes or more after a planned shift began. Breaks are not hours.")


@report("cashiers", "Staff", "Cashiers", "Bills, money taken, discounts, refunds, cancelled bills and till differences for each person.")
def cashiers(since, until):
    days = between(since, until)
    names = ("bills", "billed", "taken", "tips", "discounts", "refunds", "refunded", "cancelled", "difference")
    found = defaultdict(lambda: dict.fromkeys(names, 0))

    def fill(rows, who, **sums):
        for row in rows.values(who, f"{who}__full_name").order_by().annotate(**{f"n_{name}": how for name, how in sums.items()}):
            if row[who]:  # nobody: a guest paid online
                for name in sums:
                    found[row[who], row[f"{who}__full_name"]][name] = row[f"n_{name}"] or 0

    issued = Bill.objects.filter(status="issued", **days)
    fill(issued, "issued_by", bills=Count("id"), billed=Sum("total"), discounts=Sum("discount"))
    fill(Payment.objects.filter(**days).exclude(method__in=NOT_MONEY), "by", taken=Sum("amount"), tips=Sum("tip"))
    fill(Refund.objects.filter(**days).exclude(method__in=NOT_MONEY), "by", refunds=Count("id"), refunded=Sum("amount"))
    fill(Bill.objects.filter(status="cancelled", **days), "cancelled_by", cancelled=Count("id"))
    for shift in Shift.objects.filter(**days).select_related("cashier").prefetch_related("counts"):
        counts = sorted(shift.counts.all(), key=lambda count: count.id)
        if counts:
            found[shift.cashier_id, shift.cashier.full_name]["difference"] += counts[-1].difference
    rows = [[name, *row.values()] for (_, name), row in sorted(found.items(), key=lambda pair: -pair[1]["taken"])]
    head = [("Person", "text"), ("Bills", "number"), ("Billed", "money"), ("Taken", "money"), ("Tips", "money"), ("Discounts", "money"), ("Refunds", "number"), ("Refunded", "money"), ("Bills cancelled", "number"), ("Till difference", "money")]
    return Made([], [Table("Cashiers", head, rows, added(rows, 10) if rows else None)])


@report("kitchen", "Staff", "Kitchen", "How long tickets take at each station, how many are late, and what was refused.")
def kitchen(since, until):
    found = kitchen_report(since, until)
    whole, stations = found["performance"]["all"], found["performance"]["stations"]
    rows = [[s["name"], s["tickets"], s["target_minutes"], s["minutes"], s["late"], percent_of(s["late"], s["tickets"])] for s in stations]
    top = [("Dishes", "number", sum(day["plates"] for day in found["days"])), ("Dishes refused", "number", found["refused"])]
    if whole:
        top += [("Time per ticket", "minutes", whole["minutes"]), ("Late tickets", "percent", percent_of(whole["late"], whole["tickets"]))]
    days = [[day["day"], day["tickets"], day["plates"]] for day in found["days"]]
    return Made(
        top,
        [
            Table("Stations", [("Station", "text"), ("Tickets", "number"), ("Should take", "minutes"), ("Took", "minutes"), ("Late", "number"), ("Late in %", "percent")], rows),
            Table("Days", [("Day", "day"), ("Tickets", "number"), ("Dishes", "number")], days, None, (0, 2)),
        ],
    )


# ---------------------------------------------------------------- for the Owner


@report("profit", "Owner", "Profit and loss", "Revenue, what it cost, and what is left.", "see_profit")
def profit_and_loss(since, until):
    found = profit(since, until, "month")
    lines = [["Revenue", found["revenue"]], *([["Service charge and rounding", found["extra"]]] if found["extra"] else []), ["Food and drinks used", -found["food"]], ["Waste", -found["waste"]]]
    lines += [["Other changes of the stock", -found["other"]]] if found["other"] else []
    lines += [["Wages", -found["wages"]]] if found["wages"] else []
    lines += [["Points used and gift cards given away", -found["given"]]] if found["given"] else []
    lines += [[row["name"], -row["amount"]] for row in found["expenses"]["categories"]]
    parts = ("revenue", "extra", "food", "wages", "given", "expenses", "profit")
    months = [[f"{row['from']:%b %Y}", *(row[part] for part in parts)] for row in found["steps"]]
    names = ("Revenue", "Service charge and rounding", "Food and waste", "Wages", "Points and presents", "Expenses", "Left")
    head = [("Month", "text"), *((name, "money") for name in names)]
    note = f"Too good to be true: nobody knows what these dishes cost to make: {', '.join(found['unknown'])}." if found["unknown"] else ""
    return Made([("Left", "money", found["profit"])], [Table("Profit and loss", [("What", "text"), ("Amount", "money")], lines, ["Left", found["profit"]]), Table("Months", head, months)], note)


@report("wages", "Owner", "Wages", "What the staff cost: each finished run, each person, and next to the revenue.", "pay_wages")
def wages(since, until):
    lines = PayLine.objects.filter(run__until__range=(since, until)).select_related("run", "person").order_by("run__since", "person__full_name")
    runs, people = {}, {}
    names = ("base", "overtime", "unpaid", "late", "tips", "correction", "total")
    for line in lines:
        for key, sums in ((line.run_id, runs), (line.person_id, people)):
            row = sums.setdefault(key, [line.run if sums is runs else line.person, 0, *[0] * len(names)])
            row[1] += 1 if sums is runs else line.facts["seconds"]
            for i, name in enumerate(names, start=2):
                row[i] += getattr(line, name) * (-1 if name in ("unpaid", "late") else 1)
    total = sum(row[8] for row in runs.values())
    cost, revenue = total - sum(row[6] for row in runs.values()), figures(since, until)["revenue"]
    money = [("Pay", "money"), ("Overtime", "money"), ("Days without pay", "money"), ("Lateness", "money"), ("Tips", "money"), ("Corrections", "money"), ("Together", "money")]
    first = [[f"{row[0].since:%d %b} to {row[0].until:%d %b %Y}", row[0].get_status_display(), *row[1:]] for row in runs.values()]
    second = [[row[0].full_name, round(row[1] / 3600, 1), *row[2:]] for row in people.values()]
    return Made(
        [("Wages without tips", "money", cost), ("Part of the revenue", "percent", percent_of(cost, revenue)), ("Tips handed on", "money", total - cost)],
        [
            Table("Runs", [("Days", "text"), ("State", "text"), ("People", "number"), *money], first, added(first, 10, 2) if first else None),
            Table("People", [("Person", "text"), ("Hours", "number"), *money], second, added(second, 9) if second else None),
        ],
        "Wages count on the last day they were worked out for. Drafts are not in here.",
    )
