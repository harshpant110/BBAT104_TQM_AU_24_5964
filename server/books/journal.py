"""A double-entry list for the accountant. Every entry balances to the paisa, or there is no file."""

from collections import defaultdict

from django.db.models import Sum

from money.models import Bill, Deposit, Method, Payment, Refund
from money.pdf import credited_taxes
from people.access import Problem
from regulars.models import GiftCard
from restaurant.words import rupees
from staffing.models import PayRun
from stock.models import GoneBack, Invoice, InvoicePayment, PayWay

from .models import Expense

GUESTS, SUPPLIERS, PURCHASES, TIPS, CHARGE, ROUNDING = "Guests", "Suppliers", "Purchases", "Tips to hand on", "Service charge", "Rounding"
WAGES, STAFF = "Wages", "Wages to pay"
# Where the money is after it came in, or before it went out
PLACES = {
    Method.CASH: "Cash", Method.UPI: "Bank, UPI", Method.CARD: "Bank, cards", Method.BANK: "Bank", Method.WALLET: "Wallets", Method.OTHER: "Other money",
    Method.ONLINE: "Bank, online payments", Method.POINTS: "Points used by guests", Method.GIFT: "Gift cards to honour", Method.CREDIT: "Store credit to honour", Method.DEPOSIT: "Booking deposits held", PayWay.CHEQUE: "Bank", Expense.Source.TILL: "Cash", Expense.Source.BOX: "Petty cash",
}  # fmt: skip


def entries(since, until):
    """[(day, what, {account: paise})]. Above zero is a debit, below zero a credit."""
    days = {"day__range": (since, until)}
    found = []

    def add(day, what, amounts):
        amounts = {account: amount for account, amount in amounts.items() if amount}
        if sum(amounts.values()):
            raise Problem(500, "not_balanced", f"“{what}” of {day:%d %b %Y} does not balance by {rupees(sum(amounts.values()))}. No file was made.")
        if amounts:
            found.append((day, what, amounts))

    sales = defaultdict(lambda: defaultdict(int))
    for b in Bill.objects.filter(status="issued", **days):
        day = sales[b.day]
        for account, amount in (
            (GUESTS, b.total),
            ("Sales", -b.taxable),
            ("CGST", -b.cgst),
            ("SGST", -b.sgst),
            ("IGST", -b.igst),
            (CHARGE, -b.service_charge),
            (ROUNDING, -b.rounding),
        ):
            day[account] += amount
    for day, amounts in sales.items():
        add(day, "Sales of the day", amounts)

    money = defaultdict(lambda: defaultdict(int))
    for p in Payment.objects.filter(**days):
        money[p.day][PLACES[p.method]] += p.amount + p.tip
        money[p.day][GUESTS] -= p.amount
        money[p.day][TIPS] -= p.tip
    for day, amounts in money.items():
        add(day, "Payments of the day", amounts)

    for r in Refund.objects.filter(**days).select_related("bill").prefetch_related("bill__taxes"):
        if r.lowers_bill:
            taxes = credited_taxes(r) if r.tax else []
            cgst, sgst, igst = (sum(row[i] for row in taxes) for i in (2, 3, 4))
            other = CHARGE if r.bill.service_charge else ROUNDING
            amounts = {"Sales": r.taxable, "CGST": cgst, "SGST": sgst, "IGST": igst, other: r.amount - r.taxable - cgst - sgst - igst, GUESTS: -r.amount}
            add(r.day, f"Credit note {r.credit_note} for bill {r.bill.number}", amounts)
        add(r.day, f"Money back on bill {r.bill.number}", {GUESTS: r.amount, PLACES[r.method]: -r.amount})

    for card in GiftCard.objects.filter(**days):
        add(
            card.day,
            f"{card} {'sold' if card.paid_by else 'given away'}",
            {PLACES[card.paid_by] if card.paid_by else "Gift cards given away": card.value, PLACES[Method.GIFT]: -card.value},
        )

    for d in Deposit.objects.exclude(method="").filter(**days):
        add(d.day, f"Deposit of booking {d.booking_id}{'' if d.change > 0 else ' given back'}", {PLACES[d.method]: d.change, PLACES[Method.DEPOSIT]: -d.change})

    for e in Expense.objects.filter(status="approved", **days).select_related("category"):
        add(e.day, f"Expense {e.id}: {e.note}", {f"Expense: {e.category}": e.amount, PLACES[e.paid_from]: -e.amount})

    for i in Invoice.objects.filter(is_cancelled=False, **days).select_related("supplier"):
        add(i.day, f"Invoice {i.number} of {i.supplier}", {PURCHASES: i.total - i.gst, "GST on purchases": i.gst, SUPPLIERS: -i.total})
    for p in InvoicePayment.objects.filter(**days).exclude(way=PayWay.CREDIT).select_related("invoice__supplier"):
        what = "Payment to" if p.amount > 0 else "Payment taken back from"
        add(p.day, f"{what} {p.invoice.supplier}, invoice {p.invoice.number}", {SUPPLIERS: p.amount, PLACES[p.way]: -p.amount})
    for g in GoneBack.objects.filter(**days).select_related("delivery__supplier"):
        add(g.day, f"Goods sent back{f' to {g.delivery.supplier}' if g.delivery.supplier else ''}", {SUPPLIERS: g.value, PURCHASES: -g.value})

    finished = PayRun.objects.exclude(status="draft").annotate(sum=Sum("lines__total"), tips_sum=Sum("lines__tips"))
    for run in finished.filter(until__range=(since, until)):
        add(run.until, str(run), {WAGES: run.sum - run.tips_sum, TIPS: run.tips_sum, STAFF: -run.sum})
    for run in finished.filter(paid_on__range=(since, until)):
        add(run.paid_on, f"{run} paid", {STAFF: run.sum, PLACES[run.way]: -run.sum})
    return sorted(found, key=lambda entry: entry[0])


def rows(since, until):
    lines = [["Day", "Entry", "What", "Account", "Debit", "Credit"]]
    for number, (day, what, amounts) in enumerate(entries(since, until), start=1):
        for account, amount in sorted(amounts.items(), key=lambda pair: -pair[1]):
            lines.append([day, number, what, account, amount / 100 if amount > 0 else None, -amount / 100 if amount < 0 else None])
    return lines
