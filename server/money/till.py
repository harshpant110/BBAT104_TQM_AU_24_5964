"""Tills, petty cash, and closing the day."""

from django.db import IntegrityError, connection, transaction
from django.db.models import Case, Count, Q, Sum, When
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people.access import Problem
from people.audit import record
from people.models import Staff
from restaurant.models import Restaurant
from restaurant.words import rupees

from .approvals import Kind, ask, when_approved
from .models import BY_HAND, NOT_MONEY, Approval, Bill, CashMove, DayClose, Method, Payment, Refund, Shift, TillCount

DAY_LOCK = 7301  # any fixed number that no other lock uses

# ---------------------------------------------------------------- which day is it


def lock_day(day, closing=False):
    """Everyone recording money holds the day a little; closing it waits for them, and then keeps newcomers out."""
    with connection.cursor() as cursor:
        cursor.execute(f"SELECT pg_advisory_xact_lock{'' if closing else '_shared'}(%s, %s)", [DAY_LOCK, day.toordinal()])


def is_closed(day):
    return DayClose.objects.filter(day=day, reopened_at__isnull=True).exists()


def open_day():
    """The working day to record money on. A count of the cash waits until it is written down."""
    day = Restaurant.current().day_of()
    lock_day(day)
    return day


def not_counted(day):
    """The cash of a closed day was counted with its expenses, so none can come or go."""
    lock_day(day)
    if is_closed(day):
        raise Problem(409, "day_closed", "That day is already closed. The cash count includes its expenses.")


# ---------------------------------------------------------------- tills


def total(rows, field="amount"):
    return rows.aggregate(sum=Sum(field))["sum"] or 0


def shift_state(shift):
    """The till in figures. Expected cash is what should be in the drawer."""
    payments, refunds, moves = shift.payments, shift.refunds, shift.cashmoves
    by_method = {m.value: {"taken": 0, "tips": 0, "refunded": 0, "count": 0} for m in BY_HAND}
    for row in payments.values("method").annotate(taken=Sum("amount"), tips=Sum("tip"), count=Count("id")):
        by_method[row.pop("method")].update(row)
    for row in refunds.values("method").annotate(refunded=Sum("amount")):
        by_method[row.pop("method")].update(row)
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
    """The till they work with now. One that was counted waits for a Manager while the next one is open already."""
    shifts = Shift.objects.select_for_update(of=("self",)) if lock else Shift.objects
    first = Case(When(status="open", then=0), When(status="recount", then=1), default=2)
    return shifts.filter(cashier=user).exclude(status=Shift.Status.CLOSED).order_by(first, "-id").first()


def shift_for(user, method):
    """The till a payment or refund goes into. Online money, points, gift cards, store credit and deposits on a bill never pass a till."""
    if method == Method.ONLINE or method in NOT_MONEY:
        return None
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
    before = handed_to(request.user)
    try:
        with transaction.atomic():
            shift = Shift.objects.create(cashier=request.user, day=day, opening_cash=opening_cash, follows=before)
    except IntegrityError:
        return my_shift(request.user)  # already open, for example after a double tap
    record(
        request, "till_opened", subject=shift, opening_cash=rupees(opening_cash),
        **({"taken_over": f"{rupees(before.counted)} from {before.shift.cashier}"} if before else {}),
    )  # fmt: skip
    return shift


def handed_to(user):
    """The approved count of a drawer that waits for this cashier."""
    waiting = TillCount.objects.filter(next_cashier=user, is_approved=True, followed_by=None)
    return waiting.select_related("shift__cashier").order_by("id").last()


def unpaid_bills(cashier):
    """Bills this cashier still has to finish, apart from those of guests who pay later."""
    from .bills import with_due

    return with_due(Bill.objects.filter(cashier=cashier, on_account_at=None)).filter(Q(status="draft", order__status="open") | Q(status="issued", due__gt=0))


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


FROM_TILL = Q(kind__in=[Kind.CASH_OUT, Kind.REFUND, Kind.DEPOSIT]) | Q(kind=Kind.EXPENSE, details__from="till")


@transaction.atomic
def count_till(request, counted, note, next_cashier_id=None):
    shift = my_shift(request.user, lock=True)
    if not shift or shift.status == Shift.Status.COUNTED:
        raise Problem(409, "no_till", "Your count is waiting for approval." if shift else "Your till is not open.")
    if Approval.objects.filter(FROM_TILL, asked_by=request.user, status="waiting").exists():
        raise Problem(409, "request_waiting", "A request for cash from your till is still waiting. Settle or withdraw it first.")
    then = None
    if next_cashier_id is not None:
        then = Staff.objects.filter(pk=next_cashier_id, is_active=True).exclude(pk=request.user.pk).first()
        if not then or not then.can("take_payments"):
            raise Problem(409, "no_cashier", "Choose someone else who takes payments.", {"next_cashier_id": "Choose someone else."})
    count = TillCount.objects.create(shift=shift, counted=counted, expected=shift_state(shift)["expected_cash"], note=note, next_cashier=then)
    shift.status = Shift.Status.COUNTED
    shift.save(update_fields=["status"])
    record(
        request, "till_counted", subject=shift, reason=note, counted=rupees(counted), expected=rupees(count.expected),
        difference=rupees(count.difference), **({"next_cashier": then.full_name} if then else {}),
    )  # fmt: skip
    return shift


@transaction.atomic
def review_count(request, count_id, say_yes, note):
    count = get_object_or_404(TillCount, pk=count_id)
    # Bills are locked before tills everywhere. The next cashier finishes the ones that are open.
    passing = list(unpaid_bills(count.shift.cashier).select_for_update(of=("self",))) if say_yes and count.next_cashier_id else []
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
    Bill.objects.filter(id__in=[bill.id for bill in passing]).update(cashier=count.next_cashier_id)
    record(
        request, "till_approved" if say_yes else "till_rejected", subject=shift, reason=note, difference=rupees(count.difference),
        **({"next_cashier": count.next_cashier.full_name, "bills": len(passing)} if say_yes and count.next_cashier else {}),
    )  # fmt: skip
    return shift


# ---------------------------------------------------------------- closing the day


def cash_of(day):
    """What came into the tills on a day and what was spent from them, without the money they began with."""
    from books.models import Expense

    paid, back = Payment.objects.filter(day=day, method=Method.CASH), Refund.objects.filter(day=day, method=Method.CASH)
    # An expense that was voided left a move out and one back, which cancel each other here.
    moves = CashMove.objects.filter(day=day).exclude(expense__status="approved")
    into = total(paid) + total(paid, "tip") - total(back) + total(moves.filter(is_out=False)) - total(moves.filter(is_out=True))
    return {"sales": into, "expenses": total(Expense.objects.filter(day=day, paid_from="till", status="approved"))}


@transaction.atomic
def close_day(request, day, opening_cash, counted, note):
    if day > Restaurant.current().day_of():
        raise Problem(422, "not_yet", "That day has not happened yet.")
    lock_day(day, closing=True)
    if is_closed(day):
        raise Problem(409, "day_closed", "This day is already closed.")
    cash = cash_of(day)
    closed = DayClose.objects.create(
        day=day,
        closed_by=request.user,
        note=note,
        opening_cash=opening_cash,
        counted=counted,
        expected=opening_cash + cash["sales"] - cash["expenses"],
        summary=cash,
    )
    record(
        request, "day_closed", subject=f"{day:%d %b %Y}", reason=note, counted=rupees(counted), expected=rupees(closed.expected),
        difference=rupees(counted - closed.expected),
    )  # fmt: skip
    return closed


@when_approved(Kind.REOPEN_DAY)
def reopen_day(request, approval):
    """Nobody can ask for this any more. It answers the requests that were waiting when that changed."""
    changed = DayClose.objects.filter(day=approval.details["day"], reopened_at__isnull=True).update(
        reopened_at=timezone.now(), reopened_by=approval.decided_by, reopen_reason=approval.reason
    )
    if not changed:
        raise Problem(409, "not_closed", "This day is open already.")


def shifts_between(since, until):
    return with_counts(Shift.objects.filter(day__range=(since, until)))


def with_counts(shifts):
    return shifts.select_related("cashier", "follows__shift__cashier").prefetch_related("counts__reviewed_by", "counts__next_cashier")


def shift_row(shift):
    """One line of the settlement report."""
    count = max(shift.counts.all(), key=lambda c: c.id, default=None)
    return {
        "id": shift.id, "day": shift.day, "cashier": shift.cashier.full_name, "status": shift.status,
        "opened_at": shift.opened_at, "closed_at": shift.closed_at, **shift_state(shift),
        "taken_over": {"from": shift.follows.shift.cashier.full_name, "amount": shift.follows.counted} if shift.follows else None,
        "counts": [
            {
                "id": c.id, "counted": c.counted, "expected": c.expected, "difference": c.difference, "note": c.note,
                "counted_at": c.counted_at, "is_approved": c.is_approved,
                "reviewed_by": c.reviewed_by.full_name if c.reviewed_by else "", "review_note": c.review_note,
                "next_cashier": c.next_cashier.full_name if c.next_cashier else "",
            }
            for c in shift.counts.all()
        ],
        "difference": count.difference if count else None,
        **{name: {"count": bills.count(), "amount": total(bills, field)} for name, (bills, field) in taken_off(shift).items()},
        "moves": [{"id": m.id, "is_out": m.is_out, "amount": m.amount, "reason": m.reason, "at": m.at} for m in shift.cashmoves.all()],
    }  # fmt: skip


def taken_off(shift):
    """Bills with a discount and cancelled bills of this cashier while the till was open."""
    until = timezone.now() if shift.status == Shift.Status.OPEN else max(c.counted_at for c in shift.counts.all())
    time = (shift.opened_at, until)
    return {
        "discounts": (Bill.objects.filter(issued_by=shift.cashier, issued_at__range=time, status="issued", discount__gt=0), "discount"),
        "cancelled": (Bill.objects.filter(cashier=shift.cashier, cancelled_at__range=time), "total"),
    }


def settlement(shift):
    """The settlement as a spreadsheet: money by method, what was taken off or cancelled, and the count."""
    row = shift_row(shift)
    of = lambda name: [row[name]["count"], row[name]["amount"] / 100]  # noqa: E731
    lines = [
        ["Cashier", row["cashier"]], ["Day", row["day"]], ["Opened", shift.opened_at],
        ["Closed", shift.closed_at or "Still open"], [],
        ["Way to pay", "Payments", "Money in", "Tips", "Money back", "Left"],
    ]  # fmt: skip
    for method in BY_HAND:
        m = row["by_method"][method.value]
        lines.append([method.label, m["count"], m["taken"] / 100, m["tips"] / 100, m["refunded"] / 100, (m["taken"] + m["tips"] - m["refunded"]) / 100])
    lines += [
        [], ["", "Bills", "Amount"], ["Discounts", *of("discounts")], ["Cancelled bills", *of("cancelled")], [], ["Cash", "", "Amount"],
        ["Opening cash", "", row["opening_cash"] / 100], ["Put in", "", row["cash_in"] / 100], ["Taken out", "", row["cash_out"] / 100],
        ["Expected", "", row["expected_cash"] / 100],
    ]  # fmt: skip
    for c in row["counts"]:
        said = "Waiting" if c["is_approved"] is None else "Approved" if c["is_approved"] else "Rejected"
        lines += [["Counted", "", c["counted"] / 100, said, c["note"], c["review_note"]], ["Difference", "", c["difference"] / 100]]
    return lines
