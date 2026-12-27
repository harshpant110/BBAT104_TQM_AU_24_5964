from typing import Annotated, Literal
from uuid import UUID

from django.db import transaction
from django.shortcuts import get_object_or_404
from ninja import Router, Schema
from pydantic import StringConstraints

from people.access import Problem, needs
from people.fields import Limited, Paise, Reason, SomePaise
from people.models import Staff
from people.permissions import Role
from restaurant.models import Restaurant
from service import menu
from service import orders as order_rules
from service.api import CancelLinesIn, person
from service.bookings import seen_by
from service.models import Booking, Order

from . import approvals, deposits
from .models import BY_HAND, Approval

router = Router()
PAGE = 50


class OnTheSpot(Schema):
    """An approver standing at this screen: who, and their PIN or password. Optional on every request that may need approval."""

    approver_id: int | None = None
    pin: Annotated[str, StringConstraints(max_length=128)] = ""  # or their password, when they have no PIN


def with_pin(request, data):
    return approvals.person_with_pin(request, data.approver_id, data.pin)


def period(since, until):
    today = Restaurant.current().day_of()
    since, until = since or today, until or today
    if since > until:
        raise Problem(422, "bad_dates", "The first day is after the last day.", {"since": "After the last day."})
    if (until - since).days > 750:
        raise Problem(422, "bad_dates", "Choose at most two years.", {"since": "Too long ago."})
    return since, until


# ---------------------------------------------------------------- approvals


def approval_dict(a):
    return {
        "id": a.id, "kind": a.kind, "kind_name": a.get_kind_display(), "status": a.status, "summary": a.summary, "amount": a.amount,
        "reason": a.reason, "needs_owner": a.needs_owner, "order_id": a.order_id, "bill_id": a.bill_id,
        "asked_by": person(a.asked_by), "asked_at": a.asked_at,
        "decided_by": person(a.decided_by), "decided_at": a.decided_at, "note": a.note,
    }  # fmt: skip


def outcome(approval):
    """What a screen needs after an action that may have become a request."""
    return approval_dict(approval) if approval else None


ASKS = needs("take_orders", "take_payments", "approve_requests")


@router.get("/approvals", auth=needs("approve_requests"))
def list_approvals(request, status: Literal["waiting", "decided"] = "waiting", page: int = 1):
    found = Approval.objects.select_related("asked_by", "decided_by")
    found = found.filter(status="waiting") if status == "waiting" else found.exclude(status="waiting")
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(found[start : start + PAGE + 1])
    me = request.user
    return {
        "approvals": [{**approval_dict(a), "can_decide": a.asked_by_id != me.id and (not a.needs_owner or me.role == Role.OWNER)} for a in rows[:PAGE]],
        "more": len(rows) > PAGE,
    }


@router.get("/approvals/mine", auth=ASKS)
def list_my_requests(request):
    mine = Approval.objects.filter(asked_by=request.user).select_related("asked_by", "decided_by")[:PAGE]
    return {"approvals": [approval_dict(a) for a in mine]}


class DecisionIn(Schema):
    approve: bool
    note: Limited(300) = ""


@router.post("/approvals/{int:approval_id}/decide", auth=needs("approve_requests"))
def decide(request, approval_id: int, data: DecisionIn):
    return approval_dict(approvals.decide(request, approval_id, data.approve, data.note))


@router.post("/approvals/{int:approval_id}/withdraw", auth=ASKS)
def withdraw(request, approval_id: int):
    return approval_dict(approvals.withdraw(request, approval_id))


@router.get("/approvers", auth=ASKS)
def list_approvers(request):
    """Who could approve on this screen, with their PIN or, without one, their password."""
    people = Staff.objects.filter(is_active=True, must_change_password=False).exclude(pk=request.user.pk)
    return {"approvers": [{**person(p), "is_owner": p.role == Role.OWNER, "has_pin": bool(p.pin)} for p in people if p.can("approve_requests")]}


class AskToCancelIn(CancelLinesIn, OnTheSpot):
    whole: bool = False  # and the order itself, once nothing is left on it


@router.post("/orders/{int:order_id}/ask-to-cancel", auth=needs("take_orders"))
def ask_to_cancel(request, order_id: int, data: AskToCancelIn):
    """A waiter asks to cancel dishes the kitchen already has. Up to the Owner's limit for one order it happens at once: null."""
    approver = with_pin(request, data)
    with transaction.atomic():
        order = order_rules.order_to_change(request.user, order_id)
        order_rules.refuse_if_billed(order)
        lines = {line.id: line for line in order.lines.filter(part_of=None).exclude(status="cancelled")}
        wanted = data.wanted()
        if any(line_id not in lines or quantity > lines[line_id].quantity for line_id, quantity in wanted.items()):
            raise Problem(409, "line_gone", "Some of these dishes are already cancelled. Look at the order again.")
        dishes = ", ".join(f"{quantity} × {lines[line_id].name}" for line_id, quantity in wanted.items())
        gone = order.lines.filter(status="cancelled", refused=False, part_of=None).exclude(ticket__number=None)
        amount = sum(lines[i].unit_price * q for i, q in wanted.items())
        if sum(line.amount for line in gone) + amount <= Restaurant.current().cancel_limit:
            order_rules.cancel_lines(request, order, wanted, data.reason)
            if data.whole:
                order_rules.end_if_empty(request, order, data.reason)
            return None
        approval = approvals.ask(
            request, Approval.Kind.CANCEL_DISHES, order=order, reason=data.reason, approver=approver,
            summary=f"Cancel {dishes} on {order}"[:300], amount=amount,
            details={"dishes": {str(line_id): quantity for line_id, quantity in wanted.items()}, "whole": data.whole},
        )  # fmt: skip
    return outcome(approval)


@approvals.when_approved(Approval.Kind.MOVE_TABLE)
def move_approved(request, approval):
    """Waiters used to ask for this. Now they do it themselves; requests from before can still be answered."""
    order_rules.put_at_table(request, still_open(approval.order), approval.details["table"])


class AskToHandOverIn(OnTheSpot):
    waiter_id: int
    reason: Reason


@router.post("/orders/{int:order_id}/ask-to-hand-over", auth=needs("take_orders"))
def ask_to_hand_over(request, order_id: int, data: AskToHandOverIn):
    """A waiter asks that someone else looks after an order."""
    approver = with_pin(request, data)
    with transaction.atomic():
        order, waiter = order_rules.order_to_change(request.user, order_id), order_rules.waiter_for(data.waiter_id)
        approval = approvals.ask(
            request, Approval.Kind.HAND_OVER, order=order, reason=data.reason, approver=approver, details={"waiter": waiter.id},
            summary=f"Give {order} to {waiter}",
        )  # fmt: skip
    return outcome(approval)


@approvals.when_approved(Approval.Kind.HAND_OVER)
def hand_over_approved(request, approval):
    order_rules.hand_over(request, still_open(approval.order), approval.details["waiter"], approval.reason)


def still_open(order):
    if order.status != Order.Status.OPEN:
        raise Problem(409, "order_finished", "This order is already finished.")
    return order


@approvals.when_approved(Approval.Kind.PRICE_CHANGE)
def prices_approved(request, approval):
    menu.set_prices({int(dish_id): new for dish_id, new in approval.details["prices"].items()})


# ---------------------------------------------------------------- deposits for bookings

KEEPS_BOOKINGS = needs("manage_bookings")


def deposit_and_request(booking_id, approval=None):
    booking = get_object_or_404(deposits.with_deposits(Booking.objects), pk=booking_id)
    waiting = Approval.objects.filter(kind=Approval.Kind.DEPOSIT, status="waiting", details__booking=booking_id).select_related("asked_by", "decided_by")
    return {"deposit": deposits.deposit_dict(booking), "waiting": [approval_dict(a) for a in waiting], "asked": outcome(approval)}


@router.get("/bookings/{int:booking_id}/deposit", auth=KEEPS_BOOKINGS)
def read_deposit(request, booking_id: int):
    return deposit_and_request(booking_id)


class AskDepositIn(Schema):
    amount: Paise


@router.put("/bookings/{int:booking_id}/deposit", auth=KEEPS_BOOKINGS)
def ask_for_deposit(request, booking_id: int, data: AskDepositIn):
    deposits.ask_for(request, booking_id, data.amount)
    return deposit_and_request(booking_id)


class DepositIn(Schema):
    key: UUID
    method: Literal[tuple(BY_HAND)]
    amount: SomePaise
    reference: Limited(60) = ""


@router.post("/bookings/{int:booking_id}/deposit/payments", auth=KEEPS_BOOKINGS)
def take_deposit(request, booking_id: int, data: DepositIn):
    deposits.take(request, booking_id, **data.dict())
    return deposit_and_request(booking_id)


class DepositOnIn(Schema):
    order_id: int


@router.post("/bookings/{int:booking_id}/deposit/apply", auth=KEEPS_BOOKINGS)
def apply_deposit(request, booking_id: int, data: DepositOnIn):
    deposits.put_on(request, booking_id, data.order_id)
    return deposit_and_request(booking_id)


class DepositBackIn(OnTheSpot):
    key: UUID
    method: Literal[tuple(BY_HAND)]
    amount: SomePaise
    reason: Reason


@router.post("/bookings/{int:booking_id}/deposit/refunds", auth=needs("give_refunds"))
def give_deposit_back(request, booking_id: int, data: DepositBackIn):
    get_object_or_404(seen_by(request.user), pk=booking_id)
    approval = deposits.give_back(
        request, booking_id, key=data.key, method=data.method, amount=data.amount, reason=data.reason, approver=with_pin(request, data)
    )
    return deposit_and_request(booking_id, approval)
