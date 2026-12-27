"""Money guests leave ahead for a booking.

It stays theirs until a bill uses it, so it is never revenue and never counted as received a second time. Every change is a row
that stays, and what is held is their sum. The booking is locked after the bill and before the till.
"""

import uuid

from django.db import transaction
from django.db.models import Q, Sum
from django.shortcuts import get_object_or_404

from people.access import Problem
from people.audit import record
from restaurant.models import Restaurant
from restaurant.words import rupees
from service.bookings import HOLDS
from service.models import Booking, Order

from .approvals import Kind, ask, refund_for_the_owner, refuse_for_the_owner, when_approved
from .models import CashMove, Deposit, Method
from .till import needs_cash, open_day, shift_for, total

Why = Deposit.Why
OPEN = [*HOLDS, Booking.Status.SEATED]  # money can still come in

# ---------------------------------------------------------------- reading


def held(booking):
    return total(booking.deposits, "change")


def with_deposits(bookings):
    return bookings.prefetch_related("deposits__by")


def deposit_dict(booking, short=False):
    """What was asked for, came in and is still held. Nothing when nobody ever asked. Expects with_deposits for lists."""
    rows = list(booking.deposits.all())
    received = sum(row.change for row in rows if row.why == Why.IN)
    if not rows and not (booking.deposit_asked and booking.status in OPEN):
        return None
    left, used = sum(row.change for row in rows), -sum(row.change for row in rows if row.why in (Why.USED, Why.BACK))
    due = max(booking.deposit_asked - received, 0) if booking.status in OPEN else 0  # nobody owes it for a booking that is over
    if received and not left:
        state = "used" if used else "returned"
    else:
        state = "asked" if not received else "part_paid" if received < booking.deposit_asked else "paid"
    found = {"asked": booking.deposit_asked, "received": received, "held": left, "due": due, "state": state}
    if not short:
        found["rows"] = [
            {
                "id": row.id, "why": row.why, "why_name": row.get_why_display(), "method": row.method, "change": row.change, "reference": row.reference,
                "reason": row.reason, "at": row.at, "by": row.by.full_name if row.by else "",
            }
            for row in rows
        ]  # fmt: skip
    return found


def of_order(order, lock=False):
    """The bookings whose guests sit at this order, also when their own order was joined with it."""
    ids, more = [], [order.id]
    while more:
        ids += more
        more = list(Order.objects.filter(joined_into__in=more).values_list("id", flat=True))
    rows = Booking.objects.select_for_update(of=("self",)) if lock else Booking.objects
    return rows.filter(order__in=ids).order_by("pk")


def held_for(order):
    return Deposit.objects.filter(booking__in=of_order(order)).aggregate(sum=Sum("change"))["sum"] or 0


# ---------------------------------------------------------------- changing


def booking_locked(booking_id):
    return get_object_or_404(Booking.objects.select_for_update(of=("self",)), pk=booking_id)


def write(booking, why, change, *, day, by, **about):
    return Deposit.objects.create(key=about.pop("key", None) or uuid.uuid4(), booking=booking, why=why, change=change, day=day, by=by, **about)


@transaction.atomic
def ask_for(request, booking_id, amount):
    booking = booking_locked(booking_id)
    if booking.status not in OPEN:
        raise Problem(409, "wrong_state", "This booking is already over.")
    received = total(booking.deposits.filter(why=Why.IN), "change")
    if amount < received:
        raise Problem(409, "already_paid", f"{rupees(received)} was already received.", {"amount": f"At least {rupees(received)}."})
    if amount != booking.deposit_asked:
        before, booking.deposit_asked = booking.deposit_asked, amount
        booking.save(update_fields=["deposit_asked"])
        record(request, "deposit_asked", subject=f"Booking {booking.id}", amount=[rupees(before), rupees(amount)])
    return booking


@transaction.atomic
def take(request, booking_id, *, key, method, amount, reference):
    """Money the guest left. Cash goes into the till of whoever takes it."""
    booking = booking_locked(booking_id)
    if Deposit.objects.filter(key=key).exists():
        return booking
    due = (deposit_dict(booking, short=True) or {"due": 0})["due"]
    if amount > due:
        raise Problem(409, "too_much", f"Only {rupees(due)} is still asked for." if due else "No deposit is asked for.", {"amount": "Too much."})
    day, shift = open_day(), shift_for(request.user, method)
    write(booking, Why.IN, amount, key=key, method=method, reference=reference, shift=shift, day=day, by=request.user)
    if method == Method.CASH:
        move_cash(booking, key, shift, day, request.user, amount, is_out=False)
    record(request, "deposit_taken", subject=f"Booking {booking.id}", amount=rupees(amount), method=Method(method).label)
    return booking


def move_cash(booking, key, shift, day, by, amount, is_out, approval=None):
    CashMove.objects.create(
        key=key, shift=shift, day=day, by=by, is_out=is_out, amount=amount, approval=approval,
        reason=f"Deposit of booking {booking.id}{' given back' if is_out else ''}",
    )  # fmt: skip


@transaction.atomic
def give_back(request, booking_id, *, key, method, amount, reason, approver=None):
    """Returns held money, or asks for approval above the same limits as a refund. Returns the request, if any."""
    user, restaurant, booking = request.user, Restaurant.current(), booking_locked(booking_id)
    if Deposit.objects.filter(key=key).exists():
        return None
    refuse_too_much(booking, amount)
    so_far = returned(booking) + amount
    needs_owner = refund_for_the_owner(so_far)
    if not needs_owner and (user.can("approve_requests") or so_far <= restaurant.refund_limit):
        write_back(request, booking, user, key, method, amount, reason)
        return None
    return ask(
        request, Kind.DEPOSIT, reason=reason, amount=amount, needs_owner=needs_owner, approver=approver,
        summary=f"Give back {rupees(amount)} of the deposit for booking {booking.id} by {Method(method).label}",
        details={"key": str(key), "booking": booking.id, "method": method},
    )  # fmt: skip


@when_approved(Kind.DEPOSIT)
def give_back_approved(request, approval):
    booking = booking_locked(approval.details["booking"])
    refuse_too_much(booking, approval.amount)
    refuse_for_the_owner(approval, returned(booking) + approval.amount)
    write_back(request, booking, approval.asked_by, approval.details["key"], approval.details["method"], approval.amount, approval.reason, approval)


def returned(booking):
    return -total(booking.deposits.filter(why=Why.RETURNED), "change")


def refuse_too_much(booking, amount):
    left = held(booking)
    if amount > left:
        raise Problem(
            409, "too_much", f"Only {rupees(left)} is held for this booking." if left else "Nothing is held for this booking.", {"amount": "Too much."}
        )


def write_back(request, booking, person, key, method, amount, reason, approval=None):
    day, shift = open_day(), shift_for(person, method)
    if method == Method.CASH:
        needs_cash(shift, amount)
        move_cash(booking, key, shift, day, person, amount, is_out=True, approval=approval)
    write(booking, Why.RETURNED, -amount, key=key, method=method, reason=reason, approval=approval, shift=shift, day=day, by=person)
    record(request, "deposit_returned", actor=person, subject=f"Booking {booking.id}", reason=reason, amount=rupees(amount), method=Method(method).label)


# ---------------------------------------------------------------- on a bill


@transaction.atomic
def put_on(request, booking_id, order_id):
    """The money held for a booking counts for an open order from now on: the bill takes it off when it is paid."""
    order = get_object_or_404(Order.objects.select_for_update(of=("self",)), pk=order_id)
    booking = booking_locked(booking_id)
    if order.status != Order.Status.OPEN:
        raise Problem(409, "order_finished", "A deposit can only be applied to a bill that is still open.")
    if not held(booking):
        raise Problem(409, "nothing_held", "No deposit money is held for this reservation to apply.")
    if booking.order_id == order.id:
        return booking
    if Booking.objects.filter(order=order).exists():
        raise Problem(409, "other_booking", "Another booking belongs to that bill. Apply this deposit to its own bill.")
    booking.order = order
    booking.save(update_fields=["order"])
    record(request, "deposit_applied", subject=f"Booking {booking.id}", order=str(order), amount=rupees(held(booking)))
    return booking


def spend(payment):
    """A bill is paid with what is held. It runs in the transaction of the payment."""
    left = payment.amount
    for booking in of_order(payment.bill.order, lock=True):
        part = min(left, held(booking))
        if part:
            write(booking, Why.USED, -part, payment=payment, day=payment.day, by=payment.by)
            left -= part
    if left:
        raise Problem(
            409,
            "not_enough",
            f"Only {rupees(payment.amount - left)} is held for this table." if left < payment.amount else "No deposit is held for this table.",
        )


def undo(refund):
    """A refund of that part is held for the booking again. Staff then give it back from there."""
    left = refund.amount
    for booking in of_order(refund.bill.order, lock=True):
        part = min(left, -total(booking.deposits.filter(Q(payment__bill=refund.bill) | Q(refund__bill=refund.bill)), "change"))
        if part > 0:
            write(booking, Why.BACK, part, refund=refund, day=refund.day, by=refund.by)
            left -= part


# ---------------------------------------------------------------- figures


def money_in(**days):
    """What came in for deposits, less what went back to guests in money. What bills used is not part of it."""
    return total(Deposit.objects.exclude(method="").filter(**days), "change")
