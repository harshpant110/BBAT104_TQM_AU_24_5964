"""Checking the bank statement: does every amount that went out belong to something written down here?"""

import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta

from django.db import transaction
from django.shortcuts import get_object_or_404

from people.access import Problem
from people.audit import record
from restaurant.sheets import read_sheet
from restaurant.words import rupees
from stock.models import InvoicePayment, PayWay

from .models import BankLine, Expense

MOST_LINES, DAYS_APART, DAYS_NEARBY = 5000, 5, 15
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
def load(request):
    """Reads a statement. Lines that came before are left out."""
    ready, problems = [], []
    for number, row in read_sheet(request, COLUMNS, MOST_LINES):
        day = read_day(row.get("day", ""))
        amounts = {side: read_amount(row[side]) if row.get(side) else 0 for side in ("amount", "out", "in")}
        if day is None or None in amounts.values():
            problems.append(
                {
                    "line": number,
                    "text": f"{row.get('day', '')} {row.get('text', '')}".strip()[:120],
                    "why": "The date cannot be read." if day is None else "The amount cannot be read.",
                }
            )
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
    if new:
        BankLine.objects.bulk_create(new)
        matched = match_nearest()
        record(request, "statement_loaded", subject="Bank statement", new=len(new), skipped=len(ready) - len(new), matched=matched)
    return {"new": len(new), "known": len(ready) - len(new), "problems": problems[:100], "problem_count": len(problems), "matched": matched}


# ---------------------------------------------------------------- what fits what


def open_lines():
    return BankLine.objects.filter(amount__lt=0, expense=None, payment=None, is_set_aside=False)


def loose_expenses():
    return Expense.objects.filter(status="approved", paid_from="bank", bank_line=None).select_related("category")


def loose_payments():
    by_bank = [PayWay.UPI, PayWay.BANK, PayWay.CARD, PayWay.CHEQUE]
    return InvoicePayment.objects.filter(way__in=by_bank, amount__gt=0, taken_back=None, bank_line=None).select_related("invoice__supplier")


def match_nearest():
    """Every open line gets the cost of the same amount that is nearest in time, if there is one within a few days."""
    lines = list(open_lines().select_for_update(of=("self",)).order_by("day", "id"))
    if not lines:
        return 0
    days, apart, costs, matched = [line.day for line in lines], timedelta(days=DAYS_APART), defaultdict(list), 0
    for rows in (loose_expenses(), loose_payments()):
        for one in rows.filter(day__range=(min(days) - apart, max(days) + apart)):
            costs[-one.amount].append(one)
    for line in lines:
        near = [one for one in costs[line.amount] if abs(one.day - line.day) <= apart]
        if near:
            one = min(near, key=lambda one: abs(one.day - line.day))
            costs[line.amount].remove(one)
            setattr(line, "expense" if isinstance(one, Expense) else "payment", one)
            line.save(update_fields=["expense", "payment"])
            matched += 1
    return matched


@transaction.atomic
def match_all(request):
    matched = match_nearest()
    if matched:
        record(request, "statement_line_changed", subject="Bank statement", matched=matched)
    return matched


def cost_dict(one):
    if isinstance(one, Expense):
        return {
            "kind": "expense",
            "id": one.id,
            "day": one.day,
            "amount": one.amount,
            "name": f"{one.category}{f', {one.payee}' if one.payee else ''}",
            "note": one.note,
        }
    return {"kind": "payment", "id": one.id, "day": one.day, "amount": one.amount, "name": one.invoice.supplier.name, "note": f"Invoice {one.invoice.number}"}


def line_dict(line):
    match = line.expense or line.payment
    status = "matched" if match else "ignored" if line.is_set_aside else "unmatched"
    return {"id": line.id, "day": line.day, "text": line.text, "amount": line.amount, "status": status, "match": cost_dict(match) if match else None}


def statement():
    lines = [line_dict(line) for line in BankLine.objects.select_related("expense__category", "payment__invoice__supplier")[:1000]]
    count = Counter(line["status"] for line in lines)
    return {
        "lines": lines, "matched": count["matched"], "unmatched": count["unmatched"],
        "money_in": sum(max(line["amount"], 0) for line in lines), "money_out": -sum(min(line["amount"], 0) for line in lines),
    }  # fmt: skip


def nearby(line_id):
    """What a person may choose from: any amount, because a bank can take a fee or two bills can be paid at once."""
    line = get_object_or_404(BankLine, pk=line_id)
    if line.amount >= 0:
        return []
    days = {"day__range": (line.day - timedelta(days=DAYS_NEARBY), line.day + timedelta(days=DAYS_NEARBY))}
    found = [*loose_expenses().filter(**days), *loose_payments().filter(**days)]
    return [cost_dict(one) for one in sorted(found, key=lambda one: one.day, reverse=True)[:50]]


@transaction.atomic
def match(request, line_id, kind, one_id):
    line = get_object_or_404(BankLine.objects.select_for_update(of=("self",)), pk=line_id)
    if line.amount >= 0 or line.expense_id or line.payment_id or line.is_set_aside:
        raise Problem(409, "line_taken", "This line is matched already, or no money went out.")
    rows = loose_expenses() if kind == "expense" else loose_payments()
    setattr(line, kind, get_object_or_404(rows.select_for_update(of=("self",)), pk=one_id))
    line.save(update_fields=["expense", "payment"])
    record(request, "statement_line_changed", subject=f"{line.day:%d %b %Y}, {rupees(-line.amount)}", matched=str(line.expense or line.payment))
    return line


@transaction.atomic
def set_aside(request, line_id, aside):
    line = get_object_or_404(BankLine.objects.select_for_update(of=("self",)), pk=line_id)
    if aside and (line.expense_id or line.payment_id):
        raise Problem(409, "line_taken", "This line is matched. Undo that first.")
    line.is_set_aside, line.expense, line.payment = aside, None, None
    line.save(update_fields=["is_set_aside", "expense", "payment"])
    record(request, "statement_line_changed", subject=f"{line.day:%d %b %Y}, {rupees(abs(line.amount))}", set_aside=aside)
    return line
