"""More than one bill: splitting an order, joining two, and moving dishes between them. Only open orders without a bill."""

import uuid

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people.access import Problem
from people.audit import record

from .kitchen import S, Wait
from .models import Order, Ticket
from .orders import may_change, refuse_if_billed, take_part, visible_orders


def orders_to_change(user, *ids):
    """Locks open, unbilled orders in one fixed order. Whoever takes payments may split and join them, too."""
    seen = Order.objects.all() if user.can("take_payments") else visible_orders(user)
    found = {}
    for order_id in sorted(set(ids)):
        order = found[order_id] = get_object_or_404(seen.select_for_update(of=("self",)), pk=order_id)
        if not may_change(user, order) and not user.can("take_payments"):
            raise Problem(403, "not_your_order", f"This order belongs to {order.answerer}.")
        if order.status != Order.Status.OPEN:
            raise Problem(409, "order_finished", f"Order {order.id} is already finished.")
        refuse_if_billed(order)
        if order.tickets.filter(waits_for__in=[Wait.STAFF, Wait.PAYMENT]).exists():
            raise Problem(409, "not_accepted", "Something the guests ordered still waits. Answer that first.")
        if order.bills.filter(status="draft", discounts__isnull=False, discounts__removed_at=None).exists():
            raise Problem(409, "has_discount", "This bill has a discount. Remove it first, and give it again afterwards.")
        if order.online_payments.filter(status__in=["open", "paid", "odd"]).exists():
            raise Problem(409, "paying_online", "The guests are paying this order on their phone.")
    if len(found) > 1 and any(order.source == Order.Source.PLATFORM for order in found.values()):
        raise Problem(409, "app_order", "An order from a delivery app stays on its own, because the app sold it.")
    return [found[order_id] for order_id in ids]


def move(source, target, wanted):
    """Puts dishes on another order. Their ticket and how far the kitchen is stay as they are."""
    lines = {line.id: line for line in source.lines.filter(id__in=wanted, part_of=None).exclude(status=S.CANCELLED)}
    if set(lines) != set(wanted):
        raise Problem(409, "line_gone", "Some of these dishes were cancelled or moved. Look at the order again.")
    if sum(wanted.values()) >= sum(line.quantity for line in source.lines.filter(part_of=None).exclude(status=S.CANCELLED)):
        raise Problem(409, "nothing_left", "At least one dish has to stay. Join the two orders instead.")
    names = []
    for line_id, quantity in wanted.items():
        line = take_part(lines[line_id], quantity)
        for one in (line, *line.parts.all()):
            one.order, one.ticket = target, ticket_for(one.ticket, target)
            one.save(update_fields=["order", "ticket"])
        names.append(f"{quantity} × {line.name}")
    return ", ".join(names)


def ticket_for(ticket, target):
    """A ticket the kitchen has stays one ticket. One that still waits is divided, so each order lets its own dishes go."""
    if not ticket.waits_for:
        return ticket
    same = {"waits_for": ticket.waits_for, "due_at": ticket.due_at, "course_id": ticket.course_id}
    return target.tickets.filter(**same).first() or Ticket.objects.create(
        order=target, key=uuid.uuid4(), day=ticket.day, is_priority=ticket.is_priority, sent_by=ticket.sent_by, **same
    )


@transaction.atomic
def split(request, order_id, *, key, wanted):
    """A second bill for the same guests. Returns the new order."""
    [order] = orders_to_change(request.user, order_id)
    already = Order.objects.filter(key=key).first()
    if already:
        if already.split_from_id != (order.split_from_id or order.id):
            raise Problem(409, "try_again", "That did not work. Try again.")
        return already
    new = Order.objects.create(
        key=key, kind=order.kind, source=order.source, by_guest=order.by_guest, way=order.way, table=order.table, waiter=order.waiter, opened_by=request.user, day=order.day,
        guest_name=order.guest_name, guest_phone=order.guest_phone, customer=order.customer, allergies=order.allergies,
        split_from_id=order.split_from_id or order.id, came_from=order.came_from, their_number=order.their_number, gst_by_app=order.gst_by_app,
    )  # fmt: skip
    record(request, "order_split", subject=order, to=str(new), dishes=move(order, new, wanted))
    return new


@transaction.atomic
def move_dishes(request, order_id, target_id, wanted):
    if order_id == target_id:
        raise Problem(422, "same_order", "Choose another order.")
    order, target = orders_to_change(request.user, order_id, target_id)
    record(request, "dishes_moved", subject=order, to=str(target), dishes=move(order, target, wanted))
    return target


@transaction.atomic
def join(request, order_id, target_id):
    """Everything on one order. The empty one is closed, with a note saying where it went."""
    if order_id == target_id:
        raise Problem(422, "same_order", "Choose another order.")
    order, target = orders_to_change(request.user, order_id, target_id)
    if target.split_from_id == order.id:  # the table belongs to the first order, so that one stays
        order, target = target, order
    order.lines.update(order=target)
    order.tickets.update(order=target)
    for field in ("guest_name", "guest_phone", "customer_id", "note", "guests"):
        if not getattr(target, field):
            setattr(target, field, getattr(order, field))
    target.allergies = {**order.allergies, **target.allergies}
    target.save()
    joined = set(target.seats.values_list("device", flat=True))
    order.seats.exclude(device__in=joined).update(order=target)
    order.status, order.ended, order.closed_at = Order.Status.CANCELLED, Order.Ended.JOINED, timezone.now()
    order.joined_into, order.cancel_reason = target, f"Joined with order {target.id}"
    order.save(update_fields=["status", "ended", "closed_at", "joined_into", "cancel_reason"])
    record(request, "orders_joined", subject=order, to=str(target))
    return target
