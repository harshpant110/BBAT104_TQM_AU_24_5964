from typing import Annotated, Literal
from uuid import UUID

from django.db import transaction
from django.shortcuts import get_object_or_404
from ninja import Router, Schema
from pydantic import Field

from money.api import OnTheSpot, period, with_pin
from people.access import needs
from people.audit import record
from people.fields import Day, Limited, Paise, Reason, SomePaise
from people.permissions import Role
from restaurant.models import Restaurant
from restaurant.sheets import download
from restaurant.words import rupees

from . import bank, journal, reports, spending
from .models import BoxEntry, Budget, Expense

router = Router()


def expense_dict(e, user=None):
    decided = e.approval if e.approval and e.approval.decided_by else None
    return {
        "id": e.id, "day": e.day, "category_id": e.category_id, "category": e.category.name, "amount": e.amount, "paid_from": e.paid_from,
        "payee": e.payee, "receipt": e.receipt, "note": e.note, "status": e.status, "by": e.by.full_name, "at": e.at,
        "decided_by": decided.decided_by.full_name if decided else "", "answer": e.approval.note if e.approval else "",
        "voided_by": e.voided_by.full_name if e.voided_by else "", "void_reason": e.void_reason,
        "approval_id": e.approval_id if e.status == "waiting" else None, "is_mine": user is not None and e.by_id == user.id,
    }  # fmt: skip


# ---------------------------------------------------------------- expenses

WRITES = needs("record_expenses")
READS = needs("record_expenses", "approve_requests", "see_sales")
DECIDES = needs("approve_requests")


@router.get("/expenses", auth=READS)
def list_expenses(request, since: Day | None = None, until: Day | None = None):
    """Those of some days, and what waits for a decision. People who only write them down see their own newest ones."""
    user, waiting = request.user, []
    found = Expense.objects.select_related("category", "by", "approval__decided_by", "voided_by")
    if user.can("approve_requests"):
        waiting = found.filter(status="waiting").exclude(by=user).order_by("id")
        if user.role != Role.OWNER:
            waiting = waiting.filter(approval__needs_owner=False)
    if user.can("approve_requests") or user.can("see_sales"):
        rows = found.filter(day__range=period(since, until))[:500]
    else:
        rows = found.filter(by=user).order_by("-id")[:100]
    return {"expenses": [expense_dict(e, user) for e in rows], "waiting": [expense_dict(e, user) for e in waiting[:200]]}


class ExpenseIn(OnTheSpot):
    key: UUID
    day: Day
    category: Limited(60, 1)
    amount: SomePaise
    paid_from: Expense.Source
    payee: Limited(120) = ""
    receipt: Limited(60) = ""
    note: Limited(300) = ""


@router.post("/expenses", auth=WRITES)
def write_expense(request, data: ExpenseIn):
    fields = data.dict(exclude={"approver_id", "pin"})
    return expense_dict(spending.write_expense(request, **fields, approver=with_pin(request, data)), request.user)


class ReasonIn(Schema):
    reason: Reason


@router.post("/expenses/{int:expense_id}/void", auth=DECIDES)
def void_expense(request, expense_id: int, data: ReasonIn):
    return expense_dict(spending.void_expense(request, expense_id, data.reason), request.user)


# ---------------------------------------------------------------- the petty cash box


@router.get("/petty-cash", auth=WRITES)
def read_box(request):
    return {
        "amount": spending.in_the_box(),
        "entries": [
            {
                "id": b.id, "kind": b.kind, "amount": b.amount, "counted": b.counted, "at": b.at, "by": b.by.full_name,
                "note": b.expense.note if b.kind == "expense" else b.note, "expense": expense_dict(b.expense) if b.kind == "expense" else None,
            }
            for b in BoxEntry.objects.select_related("by", "expense__category", "expense__by", "expense__approval__decided_by", "expense__voided_by")[:200]
        ],
    }  # fmt: skip


class PutInIn(Schema):
    key: UUID
    amount: SomePaise
    note: Limited(300) = ""


@router.post("/petty-cash/put-in", auth=WRITES)
def put_in(request, data: PutInIn):
    spending.put_in_the_box(request, data.key, data.amount, data.note)
    return read_box(request)


class CountIn(Schema):
    key: UUID
    counted: Paise
    note: Limited(300) = ""


@router.post("/petty-cash/count", auth=WRITES)
def count_box(request, data: CountIn):
    spending.count_the_box(request, data.key, data.counted, data.note)
    return read_box(request)


# ---------------------------------------------------------------- for the Owner

OWNS = needs("see_profit")


@router.get("/budgets", auth=OWNS)
def read_budgets(request, month: Day | None = None):
    return reports.budgets(month or Restaurant.current().day_of())


class BudgetIn(Schema):
    month: Day
    category: Limited(60, 1)
    amount: Paise


@router.put("/budgets", auth=OWNS)
@transaction.atomic
def set_budget(request, data: BudgetIn):
    month, category = data.month.replace(day=1), spending.category_named(data.category)
    before = Budget.objects.select_for_update().filter(category=category, month=month).values_list("amount", flat=True).first()
    if before != data.amount:
        Budget.objects.update_or_create(category=category, month=month, defaults={"amount": data.amount})
        record(request, "budget_changed", subject=f"{month:%B %Y}", **{category.name: [before if before is None else rupees(before), rupees(data.amount)]})
    return reports.budgets(month)


@router.delete("/budgets/{int:budget_id}", auth=OWNS)
@transaction.atomic
def remove_budget(request, budget_id: int):
    budget = get_object_or_404(Budget.objects.select_for_update(of=("self",)).select_related("category"), pk=budget_id)
    record(request, "budget_changed", subject=f"{budget.month:%B %Y}", **{budget.category.name: [rupees(budget.amount), None]})
    budget.delete()
    return reports.budgets(budget.month)


@router.get("/profit", auth=OWNS)
def read_profit(request, since: Day | None = None, until: Day | None = None):
    return reports.paid_profit(*period(since, until))


@router.get("/gst", auth=OWNS)
def read_gst(request, since: Day | None = None, until: Day | None = None):
    return reports.gst(*period(since, until))


@router.get("/branches", auth=OWNS)
def read_branches(request, since: Day | None = None, until: Day | None = None):
    return reports.branches(*period(since, until))


@router.get("/balance", auth=OWNS)
def read_balance(request, day: Day | None = None):
    return reports.balance(day or Restaurant.current().day_of())


@router.get("/journal.{kind}", auth=OWNS)
def read_journal(request, kind: Literal["csv", "xlsx"], since: Day | None = None, until: Day | None = None):
    since, until = period(since, until)
    rows = journal.rows(since, until)
    record(request, "journal_made", subject=f"{since:%d %b %Y} to {until:%d %b %Y}")
    return download(f"journal-{since}-{until}", {"Journal": rows}, kind)


# ---------------------------------------------------------------- the bank statement


@router.get("/bank", auth=OWNS)
def list_bank(request):
    return bank.statement()


@router.post("/bank/file", auth=OWNS)
def load_statement(request):
    return bank.load(request)


@router.post("/bank/match", auth=OWNS)
def match_bank(request):
    return {"matched": bank.match_all(request)}


@router.get("/bank/{int:line_id}/costs", auth=OWNS)
def list_costs(request, line_id: int):
    return bank.nearby(line_id)


class MatchIn(Schema):
    kind: Literal["expense", "payment"]
    id: Annotated[int, Field(ge=1)]


@router.post("/bank/{int:line_id}/match", auth=OWNS)
def match_line(request, line_id: int, data: MatchIn):
    return bank.line_dict(bank.match(request, line_id, data.kind, data.id))


class AsideIn(Schema):
    aside: bool


@router.post("/bank/{int:line_id}/set-aside", auth=OWNS)
def set_aside(request, line_id: int, data: AsideIn):
    """Not a cost of the restaurant. Taking that back, or a match, makes the line open again."""
    return bank.line_dict(bank.set_aside(request, line_id, data.aside))
