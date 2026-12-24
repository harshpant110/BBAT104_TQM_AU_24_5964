"""Checking the bank statement: does every amount that went out belong to something written down here?"""

import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta

from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404

from people.access import Problem
from people.audit import record
from restaurant.sheets import read_sheet
from restaurant.words import rupees
from stock.models import InvoicePayment, PayWay

from .models import BankLine, Expense

MOST_LINES, DAYS_APART = 5000, 5
COLUMNS = {
    "date": "day", "transaction date": "day", "txn date": "day", "value date": "day", "tran date": "day", "day": "day",
    "description": "text", "narration": "text", "particulars": "text", "details": "text", "remarks": "text", "transaction remarks": "text",
    "amount": "amount", "amount (inr)": "amount",
    "debit": "out", "withdrawal": "out", "withdrawals": "out", "withdrawal amt.": "out", "withdrawal amount": "out", "debit amount": "out", "dr": "out",
    "credit": "in", "deposit": "in", "deposits": "in", "deposit amt.": "in", "deposit amount": "in", "credit amount": "in", "cr": "in",
}  # fmt: skip
DAY_FORMS = ["%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d/%m/%y", "%d-%m-%y", "%d %b %Y", "%d-%b-%Y", "%d-%b-%y", "%d %b %y", "%d %B %Y"]


def read_day(text):
    text = text.split("T")[0].strip()
    for form in DAY_FORMS:
        for part in (text, text.rsplit(" ", 1)[0]):  # a time may follow
            try:
                day = datetime.strptime(part, form).date()
            except ValueError:
                continue
            if 2015 <= day.year <= 2100:
                return day
    return None


def read_amount(text):
    """Paise, below zero for money that went out. The forms banks use: 1,234.50, -500, (500), 500 Dr."""
    found = re.fullmatch(r"(?P<minus>[-(])?\s*(?:₹|rs\.?|inr)?\s*(?P<number>[\d,]+(?:\.\d{1,2})?)\s*\)?\s*(?P<side>dr|cr)?\.?", text.strip(), re.IGNORECASE)
    if not found:
        return None
    whole, _, part = found["number"].replace(",", "").partition(".")
    if not whole or len(whole) > 11:
        return None
    paise = int(whole) * 100 + int(part.ljust(2, "0") or 0)
    return -paise if found["minus"] or (found["side"] or "").lower() == "dr" else paise


@transaction.atomic
def load(request, save):
    """Reads a statement. Without `save` it only says what it found."""
    ready, problems = [], []
    for number, row in read_sheet(request, COLUMNS, MOST_LINES):
        day = read_day(row.get("day", ""))
        amounts = {side: read_amount(row[side]) if row.get(side) else 0 for side in ("amount", "out", "in")}
        if day is None or None in amounts.values():
            problems.append({"line": number, "text": f"{row.get('day', '')} {row.get('text', '')}".strip()[:120], "why": "The date cannot be read." if day is None else "The amount cannot be read."})
            continue
        amount = amounts["amount"] or abs(amounts["in"]) - abs(amounts["out"])
        if amount:  # an opening balance has none
            ready.append((day, " ".join(row.get("text", "").split())[:300], amount))
    known = Counter(BankLine.objects.filter(day__in={day for day, _, _ in ready}).values_list("day", "text", "amount"))
    seen, new = Counter(), []
    for line in ready:
        seen[line] += 1
        if seen[line] > known[line]:
            new.append(BankLine(day=line[0], text=line[1], amount=line[2], nth=seen[line]))
    matched = 0
    if save and new:
        BankLine.objects.bulk_create(new)
        matched = match_the_clear_ones()
        record(request, "statement_loaded", subject="Bank statement", new=len(new), skipped=len(ready) - len(new), matched=matched)
    return {"new": len(new), "known": len(ready) - len(new), "problems": problems[:100], "problem_count": len(problems), "matched": matched, "saved": save}


# ---------------------------------------------------------------- what fits what


def open_lines():
    return BankLine.objects.filter(amount__lt=0, expense=None, payment=None, is_set_aside=False)


def loose_expenses():
    return Expense.objects.filter(status="approved", paid_from="bank", bank_line=None).select_related("category")


def loose_payments():
    by_bank = [PayWay.UPI, PayWay.BANK, PayWay.CARD, PayWay.CHEQUE]
    return InvoicePayment.objects.filter(way__in=by_bank, amount__gt=0, taken_back=None, bank_line=None).select_related("invoice__supplier")


def fitting(lines):
    """{line id: [the costs it can be]}, looked up once for all lines."""
    if not lines:
        return {}
    days, apart, costs = [line.day for line in lines], timedelta(days=DAYS_APART), defaultdict(list)
    for rows in (loose_expenses(), loose_payments()):
        for one in rows.filter(day__range=(min(days) - apart, max(days) + apart)):
            costs[-one.amount].append(one)
    return {line.id: [one for one in costs[line.amount] if abs(one.day - line.day) <= apart] for line in lines}


def match_the_clear_ones():
    """Only where one line and one cost fit each other and nothing else. The rest is for a person."""
    lines = list(open_lines().order_by("day", "id"))
    fits = fitting(lines)
    wanted = Counter((type(one), one.pk) for found in fits.values() for one in found)
    matched = 0
    for line in lines:
        found = fits[line.id]
        if len(found) == 1 and wanted[type(found[0]), found[0].pk] == 1:
            setattr(line, "expense" if isinstance(found[0], Expense) else "payment", found[0])
            line.save(update_fields=["expense", "payment"])
            matched += 1
    return matched


def cost_dict(one):
    if isinstance(one, Expense):
        return {"kind": "expense", "id": one.id, "day": one.day, "amount": one.amount, "name": f"{one.category}{f', {one.payee}' if one.payee else ''}", "note": one.note}
    return {"kind": "payment", "id": one.id, "day": one.day, "amount": one.amount, "name": one.invoice.supplier.name, "note": f"Invoice {one.invoice.number}"}


def line_dict(line, suggestions=()):
    match = line.expense or line.payment
    return {
        "id": line.id, "day": line.day, "text": line.text, "amount": line.amount, "is_set_aside": line.is_set_aside,
        "match": cost_dict(match) if match else None, "suggestions": [cost_dict(one) for one in suggestions],
    }  # fmt: skip


@transaction.atomic
def match(request, line_id, kind, one_id):
    """Says which cost a line is, or with no kind that it is none of them after all."""
    line = get_object_or_404(BankLine.objects.select_for_update(of=("self",)), pk=line_id)
    if kind and (line.amount >= 0 or line.expense_id or line.payment_id or line.is_set_aside):
        raise Problem(409, "line_taken", "This line is matched already, or no money went out.")
    line.expense = line.payment = None
    if kind:
        one = get_object_or_404(loose_expenses() if kind == "expense" else loose_payments(), pk=one_id)
        if one.amount != -line.amount or abs(one.day - line.day).days > DAYS_APART:
            raise Problem(409, "no_match", f"The amount must be the same, and the days at most {DAYS_APART} apart.")
        setattr(line, kind, one)
    line.save(update_fields=["expense", "payment"])
    record(request, "statement_line_changed", subject=f"{line.day:%d %b %Y}, {rupees(-line.amount)}", matched=str(line.expense or line.payment or "nothing"))
    return line


@transaction.atomic
def set_aside(request, line_id, aside):
    line = get_object_or_404(BankLine.objects.select_for_update(of=("self",)), pk=line_id)
    if aside and (line.expense_id or line.payment_id):
        raise Problem(409, "line_taken", "This line is matched. Undo that first.")
    line.is_set_aside = aside
    line.save(update_fields=["is_set_aside"])
    record(request, "statement_line_changed", subject=f"{line.day:%d %b %Y}, {rupees(-line.amount)}", set_aside=aside)
    return line


def lines(which, since, until):
    found = BankLine.objects.select_related("expense__category", "payment__invoice__supplier").filter(day__range=(since, until))
    is_matched = Q(expense__isnull=False) | Q(payment__isnull=False)
    match which:
        case "open":
            return found.filter(amount__lt=0, is_set_aside=False).exclude(is_matched)
        case "matched":
            return found.filter(is_matched)
        case "aside":
            return found.filter(is_set_aside=True)
        case "in":
            return found.filter(amount__gt=0)
