"""The rules for tables, orders and kitchen tickets. Every change happens inside a transaction, order row locked first."""

from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people.access import Problem
from people.audit import record
from people.models import Staff
from people.permissions import Role
from restaurant.models import Restaurant, next_number

from .models import Dish, Order, OrderLine, Table, Ticket

S = OrderLine.Status
STEPS = [S.NEW, S.ACCEPTED, S.COOKING, S.READY]  # what the kitchen can set, in order
IN_KITCHEN = [S.NEW, S.ACCEPTED, S.COOKING]
CAN_ANSWER = [Role.WAITER, Role.MANAGER, Role.CASHIER]  # roles that can answer for an order


def visible_orders(user):
    if user.can("watch_service") or user.can("manage_orders"):
        return Order.objects.all()
    return Order.objects.filter(waiter=user)


def order_to_change(user, order_id):
    """Loads and locks an order this person may change. Someone else's order looks the same as a missing one."""
    order = get_object_or_404(visible_orders(user).select_for_update(of=("self",)), pk=order_id)
    if order.waiter_id != user.id and not user.can("manage_orders"):
        raise Problem(403, "not_your_order", f"This order belongs to {order.waiter}.")
    if order.status != Order.Status.OPEN:
        raise Problem(409, "order_finished", "This order is already finished.")
    return order


def refuse_if_billed(order):
    if order.is_billed:
        raise Problem(409, "already_billed", "This order already has a bill. Cancel the bill first to change the order.")


def free_table(table_id, moving_from=None):
    table = get_object_or_404(Table.objects.select_for_update(of=("self",)), pk=table_id, is_active=True)
    if table.blocked_reason:
        raise Problem(409, "table_blocked", f"{table} is blocked: {table.blocked_reason}")
    if table.orders.filter(status=Order.Status.OPEN).exists():
        raise Problem(409, "table_busy", f"{table} already has an open order.")
    return table


def waiter_for(waiter_id):
    waiter = get_object_or_404(Staff, pk=waiter_id)
    if not waiter.is_active or waiter.role not in CAN_ANSWER or not waiter.can("take_orders"):
        raise Problem(422, "not_a_waiter", f"{waiter} cannot take orders.", {"waiter_id": "Choose someone else."})
    return waiter


@transaction.atomic
def open_order(request, *, key, kind, table_id=None, waiter_id=None, guests=None, guest_name="", guest_phone=""):
    user = request.user
    waiter = user if waiter_id in (None, user.id) else waiter_for(waiter_id)
    if waiter != user and not user.can("manage_orders"):
        raise Problem(403, "not_allowed", "Only a Manager can open an order for someone else.")
    table = None
    if kind == Order.Kind.DINE_IN:
        if table_id is None:
            raise Problem(422, "no_table", "Choose a table.", {"table_id": "Choose a table."})
        # The table is locked first, so a second tap waits here and then finds the first tap's order.
        Table.objects.select_for_update(of=("self",)).filter(pk=table_id).first()
    already = Order.objects.filter(key=key, opened_by=user).first()
    if already:
        return already
    if kind == Order.Kind.DINE_IN:
        table = free_table(table_id)
        if table.waiter_id and table.waiter_id != waiter.id and not user.can("manage_orders"):
            raise Problem(403, "not_your_table", f"{table} is looked after by {table.waiter}.")
        guest_name = guest_phone = ""
    order, made = Order.objects.get_or_create(
        key=key,
        defaults={
            "kind": kind, "table": table, "waiter": waiter, "opened_by": user, "guests": guests,
            "guest_name": guest_name, "guest_phone": guest_phone, "day": Restaurant.current().day_of(),
        },
    )  # fmt: skip
    if order.opened_by_id != user.id:
        raise Problem(409, "try_again", "That did not work. Try again.")
    if made and waiter != user:
        record(request, "order_opened_for", subject=order, waiter=waiter.full_name)
    return order


def price_line(dish, option_ids):
    """Checks the chosen options against the dish's questions and works out the price."""
    chosen, wanted = [], set(option_ids)
    if len(wanted) != len(option_ids):
        raise Problem(422, "bad_options", f"{dish}: an option was chosen twice.")
    for group in dish.option_groups.all():
        picked = [option for option in group.options.all() if option.id in wanted]
        wanted -= {option.id for option in picked}
        if not group.pick_min <= len(picked) <= group.pick_max:
            raise Problem(422, "bad_options", f"{dish}: choose {how_many(group)} for “{group.name}”.")
        chosen += [{"name": option.name, "price": option.price} for option in picked]
    if wanted:
        raise Problem(422, "bad_options", f"The options for {dish} have changed. Choose them again.")
    return chosen, dish.price + sum(option["price"] for option in chosen)


def how_many(group):
    if group.pick_min == group.pick_max:
        return str(group.pick_min)
    return f"up to {group.pick_max}" if not group.pick_min else f"{group.pick_min} to {group.pick_max}"


@transaction.atomic
def send_to_kitchen(request, order_id, *, key, items, is_priority):
    order = order_to_change(request.user, order_id)
    already = Ticket.objects.filter(key=key, order=order).first()
    if already:
        return already
    refuse_if_billed(order)
    # The dishes are locked, so one cannot be marked sold out between this check and the ticket.
    dishes = {
        dish.id: dish
        for dish in Dish.objects.select_for_update(of=("self",), no_key=True)
        .filter(id__in={item.dish_id for item in items})
        .order_by("id")
        .prefetch_related("option_groups__options")
    }
    lines, sold_out = [], []
    for item in items:
        dish = dishes.get(item.dish_id)
        if not dish or not dish.is_active:
            raise Problem(409, "dish_gone", "A dish in this order is no longer on the menu. Remove it and try again.")
        if not dish.is_available:
            sold_out.append(dish.name)
            continue
        options, unit_price = price_line(dish, item.options)
        lines.append(
            OrderLine(
                order=order, dish=dish, name=dish.name, food_type=dish.food_type, options=options,
                unit_price=unit_price, quantity=item.quantity, note=item.note,
            )
        )  # fmt: skip
    if sold_out:
        raise Problem(409, "sold_out", f"Sold out: {', '.join(sorted(set(sold_out)))}. Remove it and send again.")
    ticket = Ticket.objects.create(
        order=order, key=key, day=(day := Restaurant.current().day_of()), number=next_number(f"ticket {day}"),
        is_priority=is_priority, sent_by=request.user,
    )  # fmt: skip
    for line in lines:
        line.ticket = ticket
    OrderLine.objects.bulk_create(lines)
    if order.bill_asked_at:
        order.bill_asked_at = None  # the guests ordered more
        order.save(update_fields=["bill_asked_at"])
    return ticket


def move_lines(lines, to):
    """Kitchen progress. Served and cancelled lines stay as they are."""
    now = timezone.now()
    for line in lines:
        if line.status in STEPS and line.status != to:
            line.status = to
            line.ready_at = now if to == S.READY else None
            line.save(update_fields=["status", "ready_at"])


@transaction.atomic
def serve(request, order_id, line_ids=None):
    order = order_to_change(request.user, order_id)
    ready = order.lines.filter(status=S.READY)
    if line_ids is not None:
        ready = ready.filter(id__in=line_ids)
    ready.update(status=S.SERVED, served_at=timezone.now())
    close_if_finished(order)
    return order


def close_if_finished(order):
    """A paid order ends by itself once the kitchen owes it nothing. That frees the table."""
    if order.status != Order.Status.OPEN or not order.is_paid:
        return
    waiting = order.lines.filter(status__in=IN_KITCHEN + ([S.READY] if order.kind == Order.Kind.TAKEAWAY else []))
    if waiting.exists():
        return
    now = timezone.now()
    order.lines.filter(status=S.READY).update(status=S.SERVED, served_at=now)
    order.status, order.closed_at = Order.Status.CLOSED, now
    order.save(update_fields=["status", "closed_at"])


def cancel_lines(request, order, wanted, reason, actor=None):
    """Takes dishes off an order after they went to the kitchen. The caller has checked who may do this.

    `wanted` maps line ids to quantities. A part of a line becomes its own cancelled line, so nothing disappears.
    """
    actor = actor or request.user
    refuse_if_billed(order)
    lines = {line.id: line for line in order.lines.exclude(status=S.CANCELLED).filter(id__in=wanted)}
    if set(lines) != set(wanted):
        raise Problem(409, "line_gone", "Some of these dishes are already cancelled. Look at the order again.")
    cancelled = {"status": S.CANCELLED, "cancelled_by": actor, "cancel_reason": reason}
    for line_id, quantity in wanted.items():
        line = lines[line_id]
        if quantity > line.quantity:
            raise Problem(409, "too_many", f"Only {line.quantity} × {line.name} left on this order.")
        if quantity < line.quantity:
            line.quantity -= quantity
            line.save(update_fields=["quantity"])
            line.pk, line._state.adding, line.quantity = None, True, quantity
        for field, value in cancelled.items():
            setattr(line, field, value)
        line.save()
    record(
        request, "dishes_cancelled", actor=actor, subject=order, reason=reason,
        dishes=", ".join(f"{quantity} × {lines[line_id].name}" for line_id, quantity in wanted.items()),
    )  # fmt: skip


@transaction.atomic
def cancel_order(request, order_id, reason):
    order = order_to_change(request.user, order_id)
    refuse_if_billed(order)
    live = {line.id: line.quantity for line in order.lines.exclude(status=S.CANCELLED)}
    if live:
        if not request.user.can("manage_orders"):
            raise Problem(403, "already_sent", "The kitchen already has this order. Ask a Manager to cancel it.")
        if len(reason) < 3:
            raise Problem(422, "no_reason", "Say why.", {"reason": "At least 3 letters."})
        cancel_lines(request, order, live, reason)
    order.status, order.closed_at, order.cancel_reason = Order.Status.CANCELLED, timezone.now(), reason
    order.save(update_fields=["status", "closed_at", "cancel_reason"])
    record(request, "order_cancelled", subject=order, reason=reason)
    return order


@transaction.atomic
def give_to_waiter(request, order_id, waiter_id):
    order = order_to_change(request.user, order_id)
    waiter, before = waiter_for(waiter_id), order.waiter
    if waiter != before:
        order.waiter = waiter
        order.save(update_fields=["waiter"])
        record(request, "order_reassigned", subject=order, waiter=[before.full_name, waiter.full_name])
    return order


@transaction.atomic
def move_to_table(request, order_id, table_id):
    order = order_to_change(request.user, order_id)
    if order.kind != Order.Kind.DINE_IN:
        raise Problem(409, "no_table_needed", "A takeaway has no table.")
    before, order.table = str(order), free_table(table_id)
    order.save(update_fields=["table"])
    record(request, "order_moved", subject=before, to=str(order.table))
    return order


@transaction.atomic
def ask_for_bill(request, order_id):
    order = order_to_change(request.user, order_id)
    if not order.lines.exclude(status=S.CANCELLED).exists():
        raise Problem(409, "nothing_ordered", "Nothing has been ordered yet.")
    if not order.bill_asked_at:
        order.bill_asked_at = timezone.now()
        order.save(update_fields=["bill_asked_at"])
    return order


def search_orders(user, *, status="", waiter=None, table=None, since=None, until=None, text=""):
    orders = visible_orders(user)
    if status:
        orders = orders.filter(status=status)
    if waiter:
        orders = orders.filter(waiter_id=waiter)
    if table:
        orders = orders.filter(table_id=table)
    if since:
        orders = orders.filter(day__gte=since)
    if until:
        orders = orders.filter(day__lte=until)
    if text:
        number = text.lstrip("#")
        match = Q(guest_name__icontains=text) | Q(table__name__iexact=text)
        if number.isdecimal() and len(number) < 10:
            match |= Q(pk=int(number))
        orders = orders.filter(match)
    return orders.select_related("table", "waiter").prefetch_related("lines")
