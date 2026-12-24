"""Asking for, and giving, approval. What an approval does when it is granted is registered by the module that owns it."""

from django.contrib.auth.hashers import check_password
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people import limits
from people.access import Problem
from people.audit import record
from people.models import Staff
from people.permissions import Role
from restaurant.models import Restaurant
from service.models import Order

from .models import Approval, Bill

Kind, Status = Approval.Kind, Approval.Status
WHEN_APPROVED = {}


def when_approved(kind):
    def register(function):
        WHEN_APPROVED[kind] = function
        return function

    return register


WHEN_REFUSED = {}


def when_refused(kind):
    """For requests that leave something to clear up when they are rejected or withdrawn."""

    def register(function):
        WHEN_REFUSED[kind] = function
        return function

    return register


def person_with_pin(request, approver_id, pin):
    """Checks an approver's PIN typed on someone else's screen, or their password when they have no PIN.

    Call it outside any transaction: a wrong try must stay counted when the request itself is undone.
    """
    if approver_id is None:
        return None
    key = f"pin:{approver_id}"
    if limits.too_many(key, 5):
        raise Problem(429, "too_many_tries", "Too many wrong tries. Wait 15 minutes, or send the request instead.")
    person = Staff.objects.filter(pk=approver_id, is_active=True, must_change_password=False).first()
    if not person or not person.can("approve_requests") or not (check_password(pin, person.pin) if person.pin else person.check_password(pin)):
        limits.count(key)
        record(request, "wrong_pin", subject=person or "Unknown")
        raise Problem(400, "wrong_pin", "That is not right.", {"pin": "Not right."})
    limits.forget(key)
    return person


def ask(request, kind, *, summary, reason, details, amount=None, order=None, bill=None, needs_owner=False, approver=None):
    """Files a request. With an approver standing here (checked by PIN), it is decided at once."""
    order = order or (bill.order if bill else None)
    same = Approval.objects.filter(
        kind=kind, status=Status.WAITING, asked_by=request.user, order=order, bill=bill, details=details
    ).first()  # a double tap asks once
    approval = same or Approval.objects.create(
        kind=kind, summary=summary, reason=reason, details=details, amount=amount, order=order, bill=bill,
        needs_owner=needs_owner, asked_by=request.user,
    )  # fmt: skip
    if not same:
        record(request, "approval_asked", subject=summary, reason=reason)
    if approver:
        approval = settle(request, approval, approver, True, "", with_pin=True)
    return approval


@transaction.atomic
def decide(request, approval_id, say_yes, note):
    peek = get_object_or_404(Approval, pk=approval_id)
    # Same locking order as everywhere else: order, bill, then the request.
    if peek.order_id:
        Order.objects.select_for_update(of=("self",)).get(pk=peek.order_id)
    if peek.bill_id:
        Bill.objects.select_for_update(of=("self",)).get(pk=peek.bill_id)
    approval = Approval.objects.select_for_update(of=("self",)).get(pk=approval_id)
    return settle(request, approval, request.user, say_yes, note)


def settle(request, approval, person, say_yes, note, with_pin=False):
    if approval.status != Status.WAITING:
        raise Problem(409, "already_decided", f"This request was already {approval.get_status_display().lower()}.")
    if approval.asked_by_id == person.id:
        raise Problem(403, "own_request", "You cannot approve your own request.")
    if not person.can("approve_requests"):
        raise Problem(403, "not_allowed", "Your role does not allow this.")
    if approval.needs_owner and person.role != Role.OWNER:
        raise Problem(403, "needs_owner", "This is above the limit for Managers. The Owner must decide.")
    if not say_yes and len(note) < 3:
        raise Problem(422, "no_reason", "Say why you are rejecting this.", {"note": "At least 3 letters."})
    approval.status = Status.APPROVED if say_yes else Status.REJECTED
    approval.decided_by, approval.decided_at, approval.note = person, timezone.now(), note
    approval.save()
    if say_yes:
        WHEN_APPROVED[approval.kind](request, approval)
    elif approval.kind in WHEN_REFUSED:
        WHEN_REFUSED[approval.kind](request, approval)
    record(
        request, "approval_given" if say_yes else "approval_refused", actor=person, subject=approval.summary,
        reason=note or approval.reason, asked_by=approval.asked_by.full_name, **({"with_pin": True} if with_pin else {}),
    )  # fmt: skip
    return approval


def refund_for_the_owner(so_far):
    """Whether so much goes back, all refunds together, that only the Owner may agree."""
    above = Restaurant.current().owner_approves_refund
    return above is not None and so_far > above


def refuse_for_the_owner(approval, so_far):
    """Two requests may each be small enough for a Manager, and too much together. So it is looked at again when the second one is decided."""
    if refund_for_the_owner(so_far) and approval.decided_by.role != Role.OWNER:
        raise Problem(403, "needs_owner", "Together with what went back already this is above the limit for Managers. The Owner must decide.")


@transaction.atomic
def withdraw(request, approval_id):
    approval = get_object_or_404(Approval.objects.select_for_update(of=("self",)), pk=approval_id, asked_by=request.user)
    if approval.status == Status.WAITING:
        approval.status, approval.decided_at = Status.WITHDRAWN, timezone.now()
        approval.save(update_fields=["status", "decided_at"])
        if approval.kind in WHEN_REFUSED:
            WHEN_REFUSED[approval.kind](request, approval)
        record(request, "approval_withdrawn", subject=approval.summary)
    return approval
