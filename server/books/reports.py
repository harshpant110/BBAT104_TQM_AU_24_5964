"""What was spent, and what is left of the revenue."""

from collections import defaultdict
from datetime import timedelta
from decimal import Decimal

from django.db.models import Count, F, Q, Sum

from money.deposits import money_in
from money.models import NOT_MONEY, BillTax, Deposit, Payment, Refund
from money.pdf import credited_taxes
from money.reports import sums
from money.till import total
from regulars.ledger import owed_to_guests, sold_cards
from reports.desk import settled_bills
from restaurant.models import Restaurant
from service.models import Order
from staffing.models import PayLine
from stock.models import GoneBack, Invoice, InvoicePayment, Item, Move, PayWay

from .models import Budget, Expense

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


def paid_wages(**until):
    """What finished wages come to. Tips in them belong to the staff and are no cost."""
    lines = PayLine.objects.filter(run__status__in=["final", "paid"], **{f"run__until__{how}": day for how, day in until.items()})
    return lines.aggregate(sum=Sum(F("total") - F("tips")))["sum"] or 0


def paid_profit(since, until):
    """Profit and loss by what was paid: settled bills, less refunds, expenses and finished wages."""
    bills, back = settled_bills(since, until), Refund.objects.filter(lowers_bill=True, day__range=(since, until))
    sold, returned = sums(bills, "total", "cgst", "sgst", "igst"), sums(back, "amount", "tax")
    tax = sold["cgst"] + sold["sgst"] + sold["igst"] - returned["tax"]
    expenses, wages = spent(since, until), paid_wages(gte=since, lte=until)
    net = sold["total"] - tax - returned["amount"]
    return {
        "orders": bills.count(), "collected": sold["total"], "tax": tax, "refunds": returned["amount"], "net_sales": net,
        "expenses": sorted(expenses["categories"], key=lambda row: row["name"].lower()), "wages": wages, "profit": net - expenses["total"] - wages,
    }  # fmt: skip


def gst(since, until):
    """What guests paid for settled bills by rate of tax, less what went back to them."""
    rates, bills = defaultdict(lambda: [0, 0]), settled_bills(since, until)
    taxes = BillTax.objects.filter(bill__in=bills.values("id")).values("rate").order_by("rate")
    for row in taxes.annotate(sale=Sum("taxable"), tax=Sum(F("cgst") + F("sgst") + F("igst"))):
        rates[row["rate"]] = [row["sale"], row["tax"]]
    # Before the restaurant had a GST number its bills named no rate.
    rates[Decimal(0)][0] += sums(bills, "taxable")["taxable"] - sum(sale for sale, _ in rates.values())
    for refund in Refund.objects.filter(lowers_bill=True, day__range=(since, until)).select_related("bill").prefetch_related("bill__taxes"):
        for rate, taxable, *parts in credited_taxes(refund) or [(Decimal(0), refund.taxable)]:
            rates[rate][0] -= taxable
            rates[rate][1] -= sum(parts)
    return [{"rate": f"{rate.normalize():f}", "taxable": sale, "tax": tax} for rate, (sale, tax) in sorted(rates.items()) if sale or tax or len(rates) == 1]


def branches(since, until):
    """The one place there is, in the form a comparison would have."""
    bills = settled_bills(since, until)
    return {
        "name": Restaurant.current().branch_name,
        "orders": bills.count(), "sales": sums(bills, "total")["total"] + (Payment.objects.filter(bill__in=bills.values("id")).aggregate(sum=Sum("tip"))["sum"] or 0),
        "open": Order.objects.filter(status="open", is_paid=False).count(), "low": Item.objects.filter(is_active=True, low_since__isnull=False).count(),
        "stock": stock_value(),
    }  # fmt: skip


def stock_value(**until):
    """Stock that went below zero is a typing gap, not a debt."""
    return round(sum(max(row["sum"] or 0, 0) for row in Move.objects.filter(**until).values("item").order_by().annotate(sum=Sum("value"))))


def balance(day):
    """An estimate from what is written down here: what the restaurant has, and what it owes. The rest belongs to the Owner."""
    until = {"day__lte": day}
    paid_in, paid_back = (rows.filter(**until).exclude(method__in=NOT_MONEY) for rows in (Payment.objects, Refund.objects))
    received = sums(paid_in, "amount")["amount"] - sums(paid_back, "amount")["amount"] + sums(sold_cards(**until), "value")["value"] + money_in(**until)
    suppliers = sums(InvoicePayment.objects.filter(**until).exclude(way=PayWay.CREDIT), "amount")["amount"]
    expenses = sums(Expense.objects.filter(COUNTS, **until), "amount")["amount"]
    # Goods that went back lower what is owed: first the invoice, then as credit.
    owed = sums(Invoice.objects.filter(is_cancelled=False, **until), "total")["total"] - suppliers - sums(GoneBack.objects.filter(**until), "value")["value"]
    has = {"money": received - expenses - suppliers - paid_wages(lte=day), "stock": stock_value(**until)}
    owes = {"suppliers": owed, "gifts": sum(owed_to_guests(day).values()), "deposits": total(Deposit.objects.filter(**until), "change")}
    return {"has": has, "owes": owes}


def month_of(day):
    first = day.replace(day=1)
    return first, (first + timedelta(days=32)).replace(day=1) - timedelta(days=1)


def budgets(day):
    """Budget and spending of a month, by category, and what was spent without a budget."""
    first, last = month_of(day)
    used = {row["id"]: row for row in spent(first, last)["categories"]}
    rows = [
        {"id": b.id, "name": b.category.name, "budget": b.amount, "used": used.pop(b.category_id, {"amount": 0})["amount"]}
        for b in Budget.objects.filter(month=first).select_related("category").order_by("category__name")
    ]
    return {"rows": rows, "others": sorted(({"name": row["name"], "used": row["amount"]} for row in used.values()), key=lambda row: row["name"])}
