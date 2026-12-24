"""Expenses and the petty cash box.

Locking order goes on from money/bills.py: approval request, till, then the box.
"""

import uuid

from django.db import connection, transaction
from django.db.models import Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone

from money.approvals import Kind, ask, settle, when_approved, when_refused
from money.models import CashMove, Shift
from money.till import needs_cash, open_day, open_shift
from people.access import Problem
from people.audit import record
from people.models import Staff
from people.permissions import Role
from restaurant.models import Restaurant
from restaurant.words import rupees

from .models import BoxEntry, Category, Expense

Status, Source = Expense.Status, Expense.Source
BOX_LOCK = 7302  # any fixed number that no other lock uses


def in_the_box(lock=False):
    if lock:
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(%s, 0)", [BOX_LOCK])
    return BoxEntry.objects.aggregate(sum=Sum("amount"))["sum"] or 0


# ---------------------------------------------------------------- expenses


def spent_alone(person, day):
    """What this person's expenses of a day come to that nobody approved."""
    alone = Expense.objects.filter(by=person, day=day, status=Status.APPROVED, approval=None)
    return alone.aggregate(sum=Sum("amount"))["sum"] or 0


@transaction.atomic
def write_expense(request, *, key, day, category_id, amount, paid_from, payee, receipt, note, approver=None):
    """Counts at once, or waits for approval. Either way the money is gone from the box already."""
    user, restaurant = request.user, Restaurant.current()
    already = Expense.objects.filter(key=key).first()
    if already:
        return already
    today = restaurant.day_of()
    if day > today or (paid_from == Source.TILL and day != today):
        raise Problem(422, "wrong_day", "Check the day.", {"day": "Money from a till counts today." if day < today else "This day has not happened yet."})
    open_day(day)
    category = get_object_or_404(Category, pk=category_id, is_active=True)
    needs_owner = restaurant.owner_approves_expense is not None and amount > restaurant.owner_approves_expense and user.role != Role.OWNER
    if not user.can("approve_requests"):
        Staff.objects.select_for_update().get(pk=user.pk)  # two at the same moment must not both fit under the limit
    alone = user.can("approve_requests") or spent_alone(user, day) + amount <= restaurant.expense_limit
    shift = open_shift(user) if paid_from == Source.TILL else None
    needs_cash(shift, amount)
    if paid_from == Source.BOX and (left := in_the_box(lock=True)) < amount:
        raise Problem(409, "box_empty", f"There is only {rupees(left)} in the petty cash box.", {"amount": "More than the box holds."})
    expense = Expense.objects.create(
        key=key, day=day, category=category, amount=amount, paid_from=paid_from, payee=payee, receipt=receipt, note=note, by=user
    )
    if paid_from == Source.BOX:
        BoxEntry.objects.create(kind="expense", amount=-amount, expense=expense, note=f"{category}: {note}"[:300], day=today, by=user)
    record(request, "expense_written", subject=category, reason=note, amount=rupees(amount), paid_from=Source(paid_from).label)
    if alone and not needs_owner:
        count_it(expense, shift)
        return expense
    expense.approval = ask(
        request, Kind.EXPENSE, reason=note, amount=amount, needs_owner=needs_owner,
        summary=f"Expense of {rupees(amount)} for {category}{f', {payee}' if payee else ''}, paid from {Source(paid_from).label.lower()}",
        details={"expense": expense.id, "from": paid_from},
    )  # fmt: skip
    expense.save(update_fields=["approval"])
    if approver:
        settle(request, expense.approval, approver, True, "", with_pin=True)
        expense.refresh_from_db()
    return expense


def count_it(expense, shift=None):
    if shift:
        expense.cash_move = CashMove.objects.create(
            key=expense.key, shift=shift, day=expense.day, by=expense.by, is_out=True, amount=expense.amount,
            reason=f"{expense.category}: {expense.note}"[:300], approval=expense.approval,
        )  # fmt: skip
    expense.status = Status.APPROVED
    expense.save(update_fields=["status", "cash_move"])


@when_approved(Kind.EXPENSE)
def expense_approved(request, approval):
    expense = approval.expense
    open_day(expense.day)
    shift = None
    if expense.paid_from == Source.TILL:
        shift = open_shift(expense.by)
        needs_cash(shift, expense.amount)
    count_it(expense, shift)


@when_refused(Kind.EXPENSE)
def expense_refused(request, approval):
    """Rejected or withdrawn. What was taken from the box goes back in."""
    expense = approval.expense
    expense.status = Status.REJECTED
    expense.save(update_fields=["status"])
    back_in_the_box(expense, approval.decided_by or approval.asked_by, approval.note or "Withdrawn")


def back_in_the_box(expense, person, why):
    if expense.paid_from == Source.BOX:
        in_the_box(lock=True)  # whoever counts it right now counts with or without this, never half
        BoxEntry.objects.create(kind="back", amount=expense.amount, expense=expense, note=why, day=Restaurant.current().day_of(), by=person)


@transaction.atomic
def void_expense(request, expense_id, reason):
    expense = get_object_or_404(Expense.objects.select_for_update(of=("self",)).select_related("cash_move", "category"), pk=expense_id)
    if expense.status != Status.APPROVED:
        raise Problem(409, "wrong_state", f"This expense is {expense.get_status_display().lower()}. There is nothing to void.")
    if hasattr(expense, "bank_line"):
        raise Problem(409, "on_statement", "This expense is matched with a line of the bank statement. Undo that first.")
    open_day(expense.day)  # a closed day keeps its figures
    if expense.cash_move:
        shift = Shift.objects.select_for_update(of=("self",)).get(pk=expense.cash_move.shift_id)
        if shift.status != Shift.Status.OPEN:
            raise Problem(409, "till_counted", "The till it was paid from is counted already, so it stays.")
        CashMove.objects.create(
            key=uuid.uuid4(), shift=shift, day=open_day(), by=request.user, is_out=False, amount=expense.amount, reason=f"Voided expense: {reason}"[:300]
        )
    back_in_the_box(expense, request.user, reason)
    expense.status, expense.voided_by, expense.voided_at, expense.void_reason = Status.VOID, request.user, timezone.now(), reason
    expense.save(update_fields=["status", "voided_by", "voided_at", "void_reason"])
    record(request, "expense_voided", subject=expense.category, reason=reason, amount=rupees(expense.amount))
    return expense


# ---------------------------------------------------------------- the box


@transaction.atomic
def put_in_the_box(request, key, amount, note):
    day = open_day()  # the day first and then the box, like everywhere
    in_the_box(lock=True)
    if not BoxEntry.objects.filter(key=key).exists():
        BoxEntry.objects.create(key=key, kind="put_in", amount=amount, note=note, day=day, by=request.user)
        record(request, "box_filled", subject="Petty cash box", reason=note, amount=rupees(amount))


@transaction.atomic
def count_the_box(request, key, counted, note):
    """What is really there. A difference becomes a line of its own."""
    day = open_day()
    held = in_the_box(lock=True)
    if BoxEntry.objects.filter(key=key).exists():
        return
    difference = counted - held
    if difference and len(note) < 3:
        raise Problem(422, "no_reason", f"It should be {rupees(counted - difference)}. Write what you know about the difference.", {"note": "Say why."})
    BoxEntry.objects.create(key=key, kind="count", amount=difference, counted=counted, note=note, day=day, by=request.user)
    record(request, "box_counted", subject="Petty cash box", reason=note, counted=rupees(counted), difference=rupees(difference))


# ---------------------------------------------------------------- categories


@transaction.atomic
def save_categories(request, rows):
    """`rows` is the whole list as it should be. One that was used stays in the records, switched off."""
    before = {c.id: c for c in Category.objects.select_for_update()}
    names = [name.lower() for _, name, _ in rows]
    if len(set(names)) < len(names):
        raise Problem(422, "same_name", "Two categories have the same name.")
    # Two names may change places, so the old ones step aside first.
    for c in before.values():
        Category.objects.filter(pk=c.pk).update(name=f"~{c.pk}")
    for category_id, name, is_active in rows:
        if category_id is None:
            Category.objects.create(name=name, is_active=is_active)
        elif category_id in before:
            Category.objects.filter(pk=category_id).update(name=name, is_active=is_active)
            before.pop(category_id)
    for c in before.values():  # not on the list any more
        Category.objects.filter(pk=c.pk).update(name=c.name, is_active=False)
    record(request, "expense_setup_changed", subject="Categories", names=", ".join(name for _, name, on in rows if on))


def seen_expenses(user):
    """All of them for people who see sales or decide. Everyone else sees their own."""
    found = Expense.objects.select_related("category", "by", "approval__decided_by", "voided_by")
    return found if user.can("see_sales") or user.can("approve_requests") else found.filter(by=user)
