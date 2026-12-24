from typing import Annotated, Literal
from uuid import UUID

from django.db import transaction
from ninja import Router, Schema
from pydantic import Field

from money.api import OnTheSpot, period, with_pin
from money.models import Shift
from money.till import my_shift
from people.access import needs
from people.audit import changes, record
from people.fields import Day, Limited, Paise, Reason, SomePaise
from restaurant.models import Restaurant
from restaurant.sheets import download
from restaurant.words import rupees

from . import bank, journal, reports, spending
from .models import BankLine, BoxEntry, Budget, Category, Expense

router = Router()
PAGE = 50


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
def list_expenses(
    request, since: Day | None = None, until: Day | None = None, status: Literal["", "waiting", "approved", "rejected", "void"] = "",
    category: int | None = None, page: int = 1,
):  # fmt: skip
    """With what the form needs. People who only write them down see their own."""
    user = request.user
    since, until = period(since, until)
    found = spending.seen_expenses(user).filter(day__range=(since, until))
    if status:
        found = found.filter(status=status)
    if category:
        found = found.filter(category=category)
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(found[start : start + PAGE + 1])
    shift = my_shift(user) if user.can("take_payments") else None
    return {
        "expenses": [expense_dict(e, user) for e in rows[:PAGE]],
        "more": len(rows) > PAGE,
        "spent": reports.spent(since, until) if user.can("see_sales") else None,
        "categories": [{"id": c.id, "name": c.name} for c in Category.objects.filter(is_active=True)],
        "has_till": bool(shift and shift.status == Shift.Status.OPEN),
        "in_the_box": spending.in_the_box(),
        "today": Restaurant.current().day_of(),
    }


class ExpenseIn(OnTheSpot):
    key: UUID
    day: Day
    category_id: int
    amount: SomePaise
    paid_from: Expense.Source
    payee: Limited(120) = ""
    receipt: Limited(60) = ""
    note: Reason


@router.post("/expenses", auth=WRITES)
def write_expense(request, data: ExpenseIn):
    fields = data.dict(exclude={"approver_id", "pin"})
    return expense_dict(spending.write_expense(request, **fields, approver=with_pin(request, data)), request.user)


class ReasonIn(Schema):
    reason: Reason


@router.post("/expenses/{int:expense_id}/void", auth=DECIDES)
def void_expense(request, expense_id: int, data: ReasonIn):
    return expense_dict(spending.void_expense(request, expense_id, data.reason), request.user)


class CategoryIn(Schema):
    id: int | None = None
    name: Limited(60, 2)
    is_active: bool = True


class SetupIn(Schema):
    expense_limit: Paise
    categories: list[CategoryIn] = Field(max_length=100)


@router.get("/expenses/setup", auth=DECIDES)
def read_setup(request):
    restaurant = Restaurant.current()
    return {
        "expense_limit": restaurant.expense_limit, "owner_approves_expense": restaurant.owner_approves_expense,
        "categories": [{"id": c.id, "name": c.name, "is_active": c.is_active} for c in Category.objects.all()],
    }  # fmt: skip


@router.put("/expenses/setup", auth=DECIDES)
@transaction.atomic
def change_setup(request, data: SetupIn):
    restaurant = Restaurant.objects.select_for_update().get()
    changed = changes({"expense_limit": rupees(restaurant.expense_limit)}, {"expense_limit": rupees(data.expense_limit)})
    if changed:
        restaurant.expense_limit = data.expense_limit
        restaurant.save(update_fields=["expense_limit"])
        record(request, "expense_setup_changed", subject="Limit for cashiers", **changed)
    rows = [(c.id, c.name, c.is_active) for c in data.categories]
    if sorted(rows, key=str) != sorted(Category.objects.values_list("id", "name", "is_active"), key=str):
        spending.save_categories(request, rows)
    return read_setup(request)


# ---------------------------------------------------------------- the petty cash box


@router.get("/petty-cash", auth=READS)
def read_box(request, page: int = 1):
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(BoxEntry.objects.select_related("by")[start : start + PAGE + 1])
    return {
        "amount": spending.in_the_box(),
        "entries": [
            {
                "id": b.id, "kind": b.kind, "kind_name": b.get_kind_display(), "amount": b.amount, "counted": b.counted, "note": b.note,
                "at": b.at, "by": b.by.full_name,
            }
            for b in rows[:PAGE]
        ],
        "more": len(rows) > PAGE,
    }  # fmt: skip


class PutInIn(Schema):
    key: UUID
    amount: SomePaise
    note: Reason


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
    category_id: int
    amount: Paise | None  # empty: no budget


class BudgetsIn(Schema):
    month: Day
    budgets: list[BudgetIn] = Field(max_length=200)


@router.put("/budgets", auth=OWNS)
@transaction.atomic
def change_budgets(request, data: BudgetsIn):
    month = data.month.replace(day=1)
    names = dict(Category.objects.values_list("id", "name"))
    before = dict(Budget.objects.select_for_update().filter(month=month).values_list("category", "amount"))
    wanted = {b.category_id: b.amount for b in data.budgets if b.category_id in names}
    changed = changes({k: before.get(k) for k in wanted}, wanted)
    for category_id in changed:
        if wanted[category_id] is None:
            Budget.objects.filter(category=category_id, month=month).delete()
        else:
            Budget.objects.update_or_create(category_id=category_id, month=month, defaults={"amount": wanted[category_id]})
    if changed:
        record(request, "budget_changed", subject=f"{month:%B %Y}", **{names[k]: [v and rupees(v) for v in pair] for k, pair in changed.items()})
    return reports.budgets(month)


@router.get("/profit", auth=OWNS)
def read_profit(request, since: Day | None = None, until: Day | None = None, step: Literal["day", "week", "month"] = "month"):
    return reports.profit(*period(since, until), step)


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
def list_bank(request, which: Literal["open", "matched", "aside", "in"] = "open", since: Day | None = None, until: Day | None = None):
    until = until or Restaurant.current().day_of()
    since, until = period(since or until.replace(month=1, day=1), until)
    rows = list(bank.lines(which, since, until)[:301])
    fits = bank.fitting(rows[:300]) if which == "open" else {}
    return {
        "lines": [bank.line_dict(line, fits.get(line.id, ())) for line in rows[:300]], "more": len(rows) > 300,
        "open": bank.open_lines().count(), "loaded": BankLine.objects.count(), "days_apart": bank.DAYS_APART,
    }  # fmt: skip


@router.post("/bank/file", auth=OWNS)
def load_statement(request, save: bool = False):
    return bank.load(request, save)


class MatchIn(Schema):
    kind: Literal["", "expense", "payment"]
    id: Annotated[int, Field(ge=0)] = 0


@router.post("/bank/{int:line_id}/match", auth=OWNS)
def match_line(request, line_id: int, data: MatchIn):
    return bank.line_dict(bank.match(request, line_id, data.kind, data.id))


class AsideIn(Schema):
    aside: bool


@router.post("/bank/{int:line_id}/set-aside", auth=OWNS)
def set_aside(request, line_id: int, data: AsideIn):
    return bank.line_dict(bank.set_aside(request, line_id, data.aside))
