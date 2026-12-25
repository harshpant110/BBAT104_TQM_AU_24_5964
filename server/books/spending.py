"""Expenses and the petty cash box.

Locking order goes on from money/bills.py: approval request, till, then the box.
"""

import uuid

from django.db import connection, transaction
from django.db.models import Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone

from money.approvals import Kind, ask, settle, when_approved, when_refused
from money.models import Approval, CashMove, Shift
from money.till import my_shift, needs_cash, not_counted, open_day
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


def category_named(name):
    """Categories come to be by writing them down. Big and small letters make no difference."""
    found = Category.objects.filter(name__iexact=name).first()
    if not found:
        with connection.cursor() as cursor:  # two people with the same new word make one category
            cursor.execute("SELECT pg_advisory_xact_lock(%s, 1)", [BOX_LOCK])
        found, _ = Category.objects.get_or_create(name__iexact=name, defaults={"name": name})
    return found


def till_of(person):
    """Their open till, if they work with one. Without it the money counts when the day is counted."""
    shift = my_shift(person, lock=True)
    return shift if shift and shift.status == Shift.Status.OPEN else None


@transaction.atomic
def write_expense(request, *, key, day, category, amount, paid_from, payee="", receipt="", note="", approver=None):
    """Counts at once, or waits for approval. Either way the money is gone from the box already."""
    user, restaurant = request.user, Restaurant.current()
    already = Expense.objects.filter(key=key).first()
    if already:
        return already
    today = restaurant.day_of()
    if day > today:
        raise Problem(422, "wrong_day", "This day has not happened yet.", {"day": "This day has not happened yet."})
    if paid_from == Source.TILL:
        not_counted(day)
    category = category_named(category)
    needs_owner = restaurant.owner_approves_expense is not None and amount > restaurant.owner_approves_expense and user.role != Role.OWNER
    if not user.can("approve_requests"):
        Staff.objects.select_for_update().get(pk=user.pk)  # two at the same moment must not both fit under the limit
    alone = user.can("approve_requests") or spent_alone(user, day) + amount <= restaurant.expense_limit
    shift = till_of(user) if paid_from == Source.TILL else None
    needs_cash(shift, amount)
    if paid_from == Source.BOX and (left := in_the_box(lock=True)) < amount:
        raise Problem(409, "box_empty", f"There is only {rupees(left)} in the petty cash box.", {"amount": "More than the box holds."})
    expense = Expense.objects.create(
        key=key, day=day, category=category, amount=amount, paid_from=paid_from, payee=payee, receipt=receipt, note=note, by=user
    )
    if paid_from == Source.BOX:
        BoxEntry.objects.create(kind="expense", amount=-amount, expense=expense, note=str(expense)[:300], day=today, by=user)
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
            key=expense.key, shift=shift, day=open_day(), by=expense.by, is_out=True, amount=expense.amount,
            reason=str(expense)[:300], approval=expense.approval,
        )  # fmt: skip
    expense.status = Status.APPROVED
    expense.save(update_fields=["status", "cash_move"])


@when_approved(Kind.EXPENSE)
def expense_approved(request, approval):
    expense, shift = approval.expense, None
    if expense.paid_from == Source.TILL:
        not_counted(expense.day)
        shift = till_of(expense.by)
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
    asked = get_object_or_404(Expense, pk=expense_id).approval_id
    if asked:  # nobody may say yes or no to it at the same moment
        Approval.objects.select_for_update(of=("self",)).get(pk=asked)
        Approval.objects.filter(pk=asked, status="waiting").update(status="withdrawn", decided_at=timezone.now())
    expense = Expense.objects.select_for_update(of=("self",)).select_related("cash_move", "category").get(pk=expense_id)
    before = expense.status
    if before == Status.VOID:
        raise Problem(409, "wrong_state", "This expense is already voided.")
    if hasattr(expense, "bank_line"):
        raise Problem(409, "on_statement", "This expense is matched with a line of the bank statement. Undo that first.")
    if expense.paid_from == Source.TILL:
        not_counted(expense.day)
    if expense.cash_move:
        shift = Shift.objects.select_for_update(of=("self",)).get(pk=expense.cash_move.shift_id)
        if shift.status != Shift.Status.OPEN:
            raise Problem(409, "till_counted", "The till it was paid from is counted already, so it stays.")
        CashMove.objects.create(
            key=uuid.uuid4(), shift=shift, day=open_day(), by=request.user, is_out=False, amount=expense.amount, reason=f"Voided expense: {reason}"[:300]
        )
    if before != Status.REJECTED:  # that put the money back already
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
    BoxEntry.objects.create(key=key, kind="count", amount=difference, counted=counted, note=note, day=day, by=request.user)
    record(request, "box_counted", subject="Petty cash box", reason=note, counted=rupees(counted), difference=rupees(difference))
