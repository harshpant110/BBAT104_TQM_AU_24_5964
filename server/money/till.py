"""Tills, petty cash, and closing the day."""

from django.db import IntegrityError, connection, transaction
from django.db.models import Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people.access import Problem
from people.audit import record
from restaurant.models import Restaurant
from restaurant.words import rupees
from service.models import Order

from .approvals import Kind, ask, when_approved
from .models import Approval, Bill, CashMove, DayClose, Method, Shift, TillCount

DAY_LOCK = 7301  # any fixed number that no other lock uses

# ---------------------------------------------------------------- which day is it


def lock_day(day, closing=False):
    """Everyone recording money holds the day a little; closing it waits for them, and then keeps newcomers out."""
    with connection.cursor() as cursor:
        cursor.execute(f"SELECT pg_advisory_xact_lock{'' if closing else '_shared'}(%s, %s)", [DAY_LOCK, day.toordinal()])


def is_closed(day):
    return DayClose.objects.filter(day=day, reopened_at__isnull=True).exists()


def open_day(day=None):
    """The working day to record money on. Refuses if a Manager has closed it."""
    day = day or Restaurant.current().day_of()
    lock_day(day)
    if is_closed(day):
        raise Problem(409, "day_closed", f"{day:%d %b %Y} is closed. A Manager can ask the Owner to reopen it.")
    return day


# ---------------------------------------------------------------- tills


def total(rows, field="amount"):
    return rows.aggregate(sum=Sum(field))["sum"] or 0


def shift_state(shift):
    """The till in figures. Expected cash is what should be in the drawer."""
    payments, refunds, moves = shift.payments, shift.refunds, shift.cashmoves
    by_method = {}
    for method in Method:
        by_method[method.value] = {
            "taken": total(payments.filter(method=method)),
            "tips": total(payments.filter(method=method), "tip"),
            "refunded": total(refunds.filter(method=method)),
            "count": payments.filter(method=method).count(),
        }
    cash = by_method["cash"]
    cash_in, cash_out = total(moves.filter(is_out=False)), total(moves.filter(is_out=True))
    return {
        "by_method": by_method,
        "opening_cash": shift.opening_cash,
        "cash_in": cash_in,
        "cash_out": cash_out,
        "expected_cash": shift.opening_cash + cash["taken"] + cash["tips"] - cash["refunded"] + cash_in - cash_out,
    }


def my_shift(user, lock=False):
    shifts = Shift.objects.select_for_update(of=("self",)) if lock else Shift.objects
    return shifts.filter(cashier=user).exclude(status=Shift.Status.CLOSED).first()


def shift_for(user, method):
    """The till a payment or refund goes into."""
    shift = my_shift(user, lock=True)
    if shift and shift.status == Shift.Status.OPEN:
        return shift
    if method == Method.CASH and Restaurant.current().cash_needs_till:
        raise Problem(409, "no_till", "Your till is waiting for approval." if shift else "Open your till before you handle cash.")
    return None


def needs_cash(shift, amount):
    if shift and shift_state(shift)["expected_cash"] < amount:
        raise Problem(409, "not_enough_cash", f"There should be only {rupees(shift_state(shift)['expected_cash'])} in your till.")


@transaction.atomic
def open_till(request, opening_cash):
    day = open_day()
    try:
        with transaction.atomic():
            shift = Shift.objects.create(cashier=request.user, day=day, opening_cash=opening_cash)
    except IntegrityError:
        return my_shift(request.user)  # already open, for example after a double tap
    record(request, "till_opened", subject=shift, opening_cash=rupees(opening_cash))
    return shift


def open_shift(user):
    shift = my_shift(user, lock=True)
    if not shift or shift.status != Shift.Status.OPEN:
        raise Problem(409, "no_till", "Your till is not open.")
    return shift


@transaction.atomic
def move_cash(request, *, key, is_out, amount, reason, approver=None):
    """Cash in is recorded at once. Cash out always needs someone else's approval. Returns the request, if there is one."""
    if CashMove.objects.filter(key=key).exists():
        return None
    day, shift = open_day(), open_shift(request.user)
    if not is_out:
        CashMove.objects.create(key=key, shift=shift, day=day, by=request.user, is_out=False, amount=amount, reason=reason)
        record(request, "cash_in", subject=shift, reason=reason, amount=rupees(amount))
        return None
    needs_cash(shift, amount)
    return ask(
        request, Kind.CASH_OUT, summary=f"Take {rupees(amount)} from {shift}", reason=reason, amount=amount,
        details={"key": str(key), "shift": shift.id}, approver=approver,
    )  # fmt: skip


@when_approved(Kind.CASH_OUT)
def take_cash_out(request, approval):
    day, shift = open_day(), open_shift(approval.asked_by)
    if shift.id != approval.details["shift"]:
        raise Problem(409, "till_changed", "That till is closed already. Reject this request.")
    needs_cash(shift, approval.amount)
    CashMove.objects.create(
        key=approval.details["key"], shift=shift, day=day, by=approval.asked_by, is_out=True, amount=approval.amount,
        reason=approval.reason, approval=approval,
    )  # fmt: skip


@transaction.atomic
def count_till(request, counted, note):
    shift = my_shift(request.user, lock=True)
    if not shift or shift.status == Shift.Status.COUNTED:
        raise Problem(409, "no_till", "Your count is waiting for approval." if shift else "Your till is not open.")
    if Approval.objects.filter(asked_by=request.user, status="waiting", kind__in=[Kind.CASH_OUT, Kind.REFUND]).exists():
        raise Problem(409, "request_waiting", "A request for cash from your till is still waiting. Settle or withdraw it first.")
    count = TillCount.objects.create(shift=shift, counted=counted, expected=shift_state(shift)["expected_cash"], note=note)
    shift.status = Shift.Status.COUNTED
    shift.save(update_fields=["status"])
    record(
        request, "till_counted", subject=shift, reason=note, counted=rupees(counted), expected=rupees(count.expected),
        difference=rupees(count.difference),
    )  # fmt: skip
    return shift


@transaction.atomic
def review_count(request, count_id, say_yes, note):
    count = get_object_or_404(TillCount, pk=count_id)
    shift = Shift.objects.select_for_update(of=("self",)).get(pk=count.shift_id)
    count = TillCount.objects.select_for_update(of=("self",)).get(pk=count_id)
    if count.is_approved is not None:
        raise Problem(409, "already_decided", "This count was already reviewed.")
    if shift.cashier_id == request.user.id:
        raise Problem(403, "own_request", "You cannot approve your own till.")
    if len(note) < 3 and (count.difference or not say_yes):
        why = "Write what you found about the difference." if say_yes else "Say why you are rejecting this count."
        raise Problem(422, "no_reason", why, {"note": "At least 3 letters."})
    now = timezone.now()
    count.is_approved, count.reviewed_by, count.reviewed_at, count.review_note = say_yes, request.user, now, note
    count.save()
    shift.status = Shift.Status.CLOSED if say_yes else Shift.Status.RECOUNT
    shift.closed_at = now if say_yes else None
    shift.save(update_fields=["status", "closed_at"])
    record(
        request, "till_approved" if say_yes else "till_rejected", subject=shift, reason=note, difference=rupees(count.difference)
    )
    return shift


# ---------------------------------------------------------------- closing the day


def what_is_open(day):
    """What stops the day from closing, and what the Manager should know about."""
    from .bills import with_due

    return {
        "tills": [str(s) for s in Shift.objects.filter(day__lte=day).exclude(status=Shift.Status.CLOSED).select_related("cashier")],
        "requests": Approval.objects.filter(status="waiting", kind__in=[Kind.REFUND, Kind.CASH_OUT, Kind.CANCEL_BILL, Kind.DISCOUNT]).count(),
        "unpaid_bills": with_due(Bill.objects.filter(status="issued", day=day)).filter(due__gt=0).count(),
        "open_orders": Order.objects.filter(status="open", day__lte=day).count(),
    }  # fmt: skip


@transaction.atomic
def close_day(request, day, note):
    from .reports import figures

    if day > Restaurant.current().day_of():
        raise Problem(422, "not_yet", "That day has not happened yet.")
    lock_day(day, closing=True)
    if is_closed(day):
        raise Problem(409, "day_closed", "This day is already closed.")
    state = what_is_open(day)
    if state["tills"]:
        raise Problem(409, "tills_open", f"Not yet approved: {', '.join(state['tills'])}.")
    if state["requests"]:
        raise Problem(409, "requests_waiting", "Some requests are still waiting for a decision.")
    if (state["unpaid_bills"] or state["open_orders"]) and len(note) < 3:
        raise Problem(422, "no_reason", "Some orders or bills are not finished. Write why you are closing anyway.", {"note": "Say why."})
    closed = DayClose.objects.create(day=day, closed_by=request.user, note=note, summary={**figures(day, day), "open": state})
    record(request, "day_closed", subject=f"{day:%d %b %Y}", reason=note)
    return closed


@transaction.atomic
def ask_to_reopen(request, day, reason):
    if not is_closed(day):
        raise Problem(409, "not_closed", "This day is not closed.")
    return ask(
        request, Kind.REOPEN_DAY, summary=f"Reopen {day:%d %b %Y}", reason=reason, details={"day": day.isoformat()}, needs_owner=True
    )


@when_approved(Kind.REOPEN_DAY)
def reopen_day(request, approval):
    changed = DayClose.objects.filter(day=approval.details["day"], reopened_at__isnull=True).update(
        reopened_at=timezone.now(), reopened_by=approval.decided_by, reopen_reason=approval.reason
    )
    if not changed:
        raise Problem(409, "not_closed", "This day is open already.")


def shifts_between(since, until):
    return Shift.objects.filter(day__range=(since, until)).select_related("cashier").prefetch_related("counts__reviewed_by")


def shift_row(shift):
    """One line of the settlement report."""
    count = max(shift.counts.all(), key=lambda c: c.id, default=None)
    return {
        "id": shift.id, "day": shift.day, "cashier": shift.cashier.full_name, "status": shift.status,
        "opened_at": shift.opened_at, "closed_at": shift.closed_at, **shift_state(shift),
        "counts": [
            {
                "id": c.id, "counted": c.counted, "expected": c.expected, "difference": c.difference, "note": c.note,
                "counted_at": c.counted_at, "is_approved": c.is_approved,
                "reviewed_by": c.reviewed_by.full_name if c.reviewed_by else "", "review_note": c.review_note,
            }
            for c in shift.counts.all()
        ],
        "difference": count.difference if count else None,
        "moves": [{"id": m.id, "is_out": m.is_out, "amount": m.amount, "reason": m.reason, "at": m.at} for m in shift.cashmoves.all()],
    }  # fmt: skip
