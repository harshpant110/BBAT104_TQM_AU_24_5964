"""What was spent, and what is left of the revenue."""

from collections import defaultdict
from datetime import timedelta

from django.db.models import Count, F, Q, Sum

from money.deposits import money_in
from money.models import NOT_MONEY, Bill, Deposit, Payment, Refund
from money.reports import buckets, figures, start_of, sums
from money.till import total
from regulars.ledger import given_away, owed_to_guests, sold_cards
from restaurant.models import Restaurant
from staffing.wages import costs as wage_costs
from staffing.wages import owed_and_paid
from stock.models import GoneBack, Invoice, InvoicePayment, Move, PayWay, Sold
from stock.reports import KEPT_COST, food_cost

from .models import Budget, Category, Expense

COUNTS = Q(status=Expense.Status.APPROVED)


def spent(since, until):
    """Approved expenses only: what waits, was rejected or was voided is no cost."""
    found = Expense.objects.filter(COUNTS, day__range=(since, until)).order_by()
    return {
        "total": sums(found, "amount")["amount"],
        "categories": [
            {"id": row["category"], "name": row["category__name"], "amount": row["sum"], "count": row["n"]}
            for row in found.values("category", "category__name").annotate(sum=Sum("amount"), n=Count("id")).order_by("-sum")
        ],
        "sources": [
            {"name": Expense.Source(row["paid_from"]).label, "amount": row["sum"]}
            for row in found.values("paid_from").annotate(sum=Sum("amount")).order_by("-sum")
        ],
        "waiting": sums(Expense.objects.filter(status="waiting", day__range=(since, until)), "amount")["amount"],
    }


# Stock that changed its value without being bought, sold or thrown away: corrections, counts, and the difference production makes
OTHER_MOVES = [Move.Kind.CORRECTION, Move.Kind.COUNT, Move.Kind.MADE, Move.Kind.USED]


def profit(since, until, step="month"):
    """Revenue less what it cost. Food counts when it is sold, not when it is bought."""
    money, food, expenses = figures(since, until), food_cost(since, until), spent(since, until)
    sold, back = money["sold"], money["credit_notes"]
    extra = sold["service_charge"] + sold["rounding"] - (back["amount"] - back["taxable"] - back["tax"])
    moved = Move.objects.filter(kind__in=OTHER_MOVES, day__range=(since, until)).aggregate(sum=Sum("value"))["sum"] or 0
    stock = {"food": food["cost"], "waste": food["waste"], "other": -round(moved)}
    wages, given = wage_costs(since, until), given_away(since, until)
    costs = sum(stock.values()) + expenses["total"] + sum(wages.values()) + sum(given.values())
    empty = {"extra": 0, "food": 0, "wages": 0, "given": 0, "expenses": 0}
    rows = {row["from"]: {"from": row["from"], "revenue": row["revenue"], **empty} for row in buckets(since, until, step)}
    days = {"day__range": (since, until)}
    more = Sum(F("service_charge") + F("rounding"))
    for row in Bill.objects.filter(status="issued", **days).values("day").order_by("day").annotate(sum=more):
        rows[start_of(row["day"], since, step)]["extra"] += row["sum"]
    for row in Refund.objects.filter(lowers_bill=True, **days).values("day").order_by("day").annotate(sum=Sum(F("amount") - F("taxable") - F("tax"))):
        rows[start_of(row["day"], since, step)]["extra"] -= row["sum"]
    for row in Sold.objects.filter(**days).values("day").order_by("day").annotate(sum=Sum(KEPT_COST)):
        rows[start_of(row["day"], since, step)]["food"] += round(row["sum"] or 0)
    for row in Move.objects.filter(kind__in=[Move.Kind.WASTE, *OTHER_MOVES], **days).values("day").order_by("day").annotate(sum=Sum("value")):
        rows[start_of(row["day"], since, step)]["food"] -= round(row["sum"] or 0)
    for row in Expense.objects.filter(COUNTS, day__range=(since, until)).values("day").order_by("day").annotate(sum=Sum("amount")):
        rows[start_of(row["day"], since, step)]["expenses"] += row["sum"]
    for day, amount in wages.items():
        rows[start_of(day, since, step)]["wages"] += amount
    for day, amount in given.items():
        rows[start_of(day, since, step)]["given"] += amount
    income = money["revenue"] + extra
    return {
        "revenue": money["revenue"], "extra": extra, "income": income, **stock, "wages": sum(wages.values()), "given": sum(given.values()), "expenses": expenses, "costs": costs, "profit": income - costs,
        "unknown": food["unknown"],
        "steps": [{**row, "profit": row["revenue"] + row["extra"] - row["food"] - row["wages"] - row["given"] - row["expenses"]} for row in rows.values()],
    }  # fmt: skip


def balance(day):
    """An estimate from what is written down here: what the restaurant has, and what it owes."""
    until = {"day__lte": day}
    paid_in, paid_back = Payment.objects.filter(**until), Refund.objects.filter(**until)
    settled = sums(paid_in, "amount")["amount"] - sums(paid_back, "amount")["amount"]
    received = settled - sums(paid_in.filter(method__in=NOT_MONEY), "amount")["amount"] + sums(paid_back.filter(method__in=NOT_MONEY), "amount")["amount"]
    received += sums(sold_cards(**until), "value")["value"] + money_in(**until)
    billed = sums(Bill.objects.filter(status="issued", **until), "total", "cgst", "sgst", "igst")
    credited = sums(Refund.objects.filter(lowers_bill=True, **until), "amount", "tax")
    paid = InvoicePayment.objects.filter(**until)
    suppliers = sums(paid.exclude(way=PayWay.CREDIT), "amount")["amount"]
    expenses = sums(Expense.objects.filter(COUNTS, **until), "amount")["amount"]
    # Stock that went below zero is a typing gap, not a debt.
    stock = sum(max(row["sum"] or 0, 0) for row in Move.objects.filter(**until).values("item").order_by().annotate(sum=Sum("value")))
    # Goods that went back lower what is owed: first the invoice, then as credit.
    owed = sums(Invoice.objects.filter(is_cancelled=False, **until), "total")["total"] - suppliers - sums(GoneBack.objects.filter(**until), "value")["value"]
    staff, wages = owed_and_paid(day)
    has = {"money": received - expenses - suppliers - wages, "guests": billed["total"] - credited["amount"] - settled, "stock": round(stock)}
    owes = {"suppliers": owed, "staff": staff, "gifts": sum(owed_to_guests(day).values()), "deposits": total(Deposit.objects.filter(**until), "change")}
    return {
        "day": day, "received": received, "expenses": expenses, "suppliers_paid": suppliers, "wages": wages, "has": has, "owes": owes,
        "rest": sum(has.values()) - sum(owes.values()), "gst": billed["cgst"] + billed["sgst"] + billed["igst"] - credited["tax"],
    }  # fmt: skip


def month_of(day):
    first = day.replace(day=1)
    return first, (first + timedelta(days=32)).replace(day=1) - timedelta(days=1)


def budgets(day):
    first, last = month_of(day)
    planned = dict(Budget.objects.filter(month=first).values_list("category", "amount"))
    before = dict(Budget.objects.filter(month=month_of(first - timedelta(days=1))[0]).values_list("category", "amount"))
    used, waiting = defaultdict(int), defaultdict(int)
    for row in Expense.objects.filter(day__range=(first, last), status__in=["approved", "waiting"]).values("category", "status").order_by().annotate(sum=Sum("amount")):
        (used if row["status"] == "approved" else waiting)[row["category"]] = row["sum"]
    rows = [
        {
            "id": c.id, "name": c.name, "budget": planned.get(c.id), "used": used[c.id], "waiting": waiting[c.id], "before": before.get(c.id),
            "left": planned[c.id] - used[c.id] if c.id in planned else None,
        }
        for c in Category.objects.all()
        if c.is_active or c.id in planned or used[c.id]
    ]  # fmt: skip
    today = Restaurant.current().day_of()
    return {"month": first, "rows": rows, "is_over": last < today}

