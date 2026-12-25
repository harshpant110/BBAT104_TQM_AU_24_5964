"""The rules for tables, orders and kitchen tickets. Every change happens inside a transaction, order row locked first."""

from collections import Counter
from decimal import Decimal
from uuid import uuid4

from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people.access import Problem
from people.audit import record
from people.models import Staff
from people.permissions import Role
from restaurant.models import Restaurant

from .bookings import NEXT, lock_tables, move_on, refuse_if_booked
from .kitchen import IN_KITCHEN, S, Wait, check_time, follow_meals, new_ticket
from .models import Booking, Course, Dish, MealPart, Order, OrderLine, Table, Ticket, Waiting

HELD = {"blocked": "is blocked", "cleaning": "needs cleaning first", "reserved": "is kept"}
CAN_ANSWER = [Role.WAITER, Role.MANAGER, Role.CASHIER]  # roles that can answer for an order


def visible_orders(user):
    if user.can("watch_service") or user.can("manage_orders"):
        return Order.objects.all()
    mine = Q(waiter=user)
    return Order.objects.filter(mine | Q(waiter=None) if user.can("handle_guest_orders") else mine)


def works_everywhere(user):
    """A Manager, and a Cashier who takes orders: at every table, not only at their own."""
    return user.can("manage_orders") or (user.can("watch_service") and user.can("take_orders"))


def may_change(user, order):
    if order.waiter_id is None and user.can("handle_guest_orders"):
        return True
    return order.waiter_id == user.id or works_everywhere(user)


def order_to_change(user, order_id):
    """Loads and locks an order this person may change. Someone else's order looks the same as a missing one."""
    order = get_object_or_404(visible_orders(user).select_for_update(of=("self",)), pk=order_id)
    if not may_change(user, order):
        raise Problem(403, "not_your_order", f"This order belongs to {order.answerer}.")
    if order.status != Order.Status.OPEN:
        raise Problem(409, "order_finished", "This order is already finished.")
    return order


def refuse_if_billed(order):
    if order.is_billed:
        raise Problem(409, "already_billed", "This order already has a bill. Cancel the bill first to change the order.")


def free_table(table_id, for_strangers=False):
    """A table without an open order. Staff may use a reserved one: they know who sits down. Somebody from the waiting list may not."""
    table = get_object_or_404(Table.objects.select_for_update(of=("self",)), pk=table_id, is_active=True)
    if table.hold and (for_strangers or table.hold != Table.Hold.RESERVED):
        raise Problem(409, "table_blocked", f"{table} {HELD[table.hold]}{table.hold_note and ': '}{table.hold_note}")
    if table.orders.filter(status=Order.Status.OPEN).exists():
        raise Problem(409, "table_busy", f"{table} already has an open order.")
    if for_strangers:
        refuse_if_booked(table)
    return table


def end_hold(table):
    if table.hold:
        table.hold, table.hold_note, table.held_at = "", "", timezone.now()
        table.save(update_fields=["hold", "hold_note", "held_at"])


def waiter_for(waiter_id):
    waiter = get_object_or_404(Staff, pk=waiter_id)
    if not waiter.is_active or waiter.role not in CAN_ANSWER or not waiter.can("take_orders"):
        raise Problem(422, "not_a_waiter", f"{waiter} cannot take orders.", {"waiter_id": "Choose someone else."})
    return waiter


@transaction.atomic
def open_order(request, *, key, kind, table_id=None, waiter_id=None, guests=None, guest_name="", guest_phone="", way="", for_strangers=False):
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
        table = free_table(table_id, for_strangers)
        end_hold(table)
        if table.waiter_id and table.waiter_id != waiter.id:
            if not works_everywhere(user):
                raise Problem(403, "not_your_table", f"{table} is looked after by {table.waiter}.")
            # Whoever looks after the table serves this order too.
            if waiter_id is None and table.waiter.is_active and table.waiter.can("take_orders"):
                waiter = table.waiter
        way = ""
    elif way == Order.Way.PHONE and not guest_phone:
        raise Problem(422, "no_phone", "Check the marked fields.", {"guest_phone": "Write down the number of the caller."})
    order, made = Order.objects.get_or_create(
        key=key,
        defaults={
            "kind": kind, "table": table, "waiter": waiter, "opened_by": user, "guests": guests,
            "guest_name": guest_name, "guest_phone": guest_phone, "way": way, "day": Restaurant.current().day_of(),
        },
    )  # fmt: skip
    if order.opened_by_id != user.id:
        raise Problem(409, "try_again", "That did not work. Try again.")
    if made and waiter != user:
        record(request, "order_opened_for", subject=order, waiter=waiter.full_name)
    return order


@transaction.atomic
def open_beside(request, order_id, *, key):
    """One more order at the same table: another round after the bill was issued, or somebody who pays alone."""
    order = order_to_change(request.user, order_id)
    already = Order.objects.filter(key=key, opened_by=request.user).first()
    if already:
        return already
    if not order.table_id:
        raise Problem(409, "no_table_needed", "A takeaway has no table.")
    return Order.objects.create(
        key=key, kind=order.kind, table=order.table, waiter=order.waiter, opened_by=request.user, split_from_id=order.split_from_id or order.id,
        customer=order.customer if order.is_billed else None, guest_name=order.guest_name if order.is_billed else "",
        guest_phone=order.guest_phone if order.is_billed else "", allergies=order.allergies, day=Restaurant.current().day_of(),
    )  # fmt: skip


@transaction.atomic
def set_booking(request, booking_id, status, reason=""):
    """Staff move a booking on. When its guests arrive their table is occupied, when they leave it is free again unless they ordered."""
    lock_tables()
    order_id = Booking.objects.filter(pk=booking_id).values_list("order", flat=True).first()
    order = order_id and Order.objects.select_for_update(of=("self",)).get(pk=order_id)
    booking = get_object_or_404(Booking.objects.select_for_update(of=("self",)), pk=booking_id)
    if booking.status == status:
        return booking  # a second tap
    if status != Booking.Status.SEATED:
        came = booking.status == Booking.Status.SEATED
        move_on(request, booking, status, reason)
        if came and order:
            end_if_empty(request, order, "Guests left")
        return booking
    if status not in NEXT.get(booking.status, []):
        raise Problem(409, "wrong_state", f"This booking is already closed: {booking.get_status_display().lower()}.")
    if booking.table and not order:
        order = occupy(request, booking.table)
        if not Booking.objects.filter(order=order).exists():  # others may sit there already
            booking.order = order
            order.guests, order.guest_name = order.guests or booking.guests, order.guest_name or booking.name
            order.guest_phone, order.customer_id = order.guest_phone or booking.phone, order.customer_id or booking.customer_id
            order.save(update_fields=["guests", "guest_name", "guest_phone", "customer"])
    booking.status = status
    booking.save(update_fields=["status", "order"])
    record(request, "booking_seated", subject=booking, **({"order": str(booking.order)} if booking.order else {}))
    return booking


@transaction.atomic
def seat_waiting(request, waiting_id, *, key, table_id, waiter_id=None):
    """A party from the waiting list gets a table. The table is locked, so two parties can never get the same one."""
    already = Order.objects.filter(key=key, opened_by=request.user).first()
    if already:
        return already
    party = get_object_or_404(Waiting.objects.select_for_update(of=("self",)), pk=waiting_id)
    if party.status != Waiting.Status.WAITING:
        raise Problem(409, "already_seated", "This party is no longer waiting.")
    order = open_order(request, key=key, kind=Order.Kind.DINE_IN, table_id=table_id, waiter_id=waiter_id, guests=party.guests, for_strangers=True)
    order.guest_name, order.guest_phone = party.name, party.phone
    order.save(update_fields=["guest_name", "guest_phone"])
    party.status, party.ended_at, party.order = Waiting.Status.SEATED, timezone.now(), order
    party.save(update_fields=["status", "ended_at", "order"])
    return order


# ---------------------------------------------------------------- what dishes cost


def price_options(dish, option_ids):
    """Checks the chosen options against the dish's questions."""
    chosen, wanted = [], set(option_ids)
    if len(wanted) != len(option_ids):
        raise Problem(422, "bad_options", f"{dish}: an option was chosen twice.")
    for group in dish.groups:
        picked = [option for option in group.options.all() if option.id in wanted]
        wanted -= {option.id for option in picked}
        if not group.pick_min <= len(picked) <= group.pick_max:
            raise Problem(422, "bad_options", f"{dish}: choose {how_many(group)} for “{group.name}”.")
        chosen += [{"id": option.id, "name": option.name, "price": option.price} for option in picked]
    if wanted:
        raise Problem(422, "bad_options", f"The options for {dish} have changed. Choose them again.")
    return chosen


def how_many(group):
    if group.pick_min == group.pick_max:
        return str(group.pick_min)
    return f"up to {group.pick_max}" if not group.pick_min else f"{group.pick_min} to {group.pick_max}"


def kilos(grams):
    return f"{grams / 1000:.3f} kg"


def price_portion(dish, item, by_guest):
    """The name, the price and the size of what was chosen: whole, half, a weight, or a one-off portion."""
    if dish.per_kilo:
        grams = (item.gross_grams or 0) - (item.tare_grams or 0)
        if not 0 < grams <= 50_000 or item.quantity != 1:
            raise Problem(422, "no_weight", f"Enter the weight of {dish}.", {"gross_grams": "More than the container."})
        price = (dish.price * grams + 500) // 1000
        return {"name": f"{dish.name}, {kilos(grams)}", "unit_price": price, "share": Decimal(grams) / 1000, "grams": grams}
    if item.portion == "half":
        if dish.half_price is None:
            raise Problem(409, "no_half", f"{dish} has no half portion. Choose it again.")
        return {"name": f"{dish.name}, half", "unit_price": dish.half_price, "share": Decimal("0.5")}
    if item.portion == "own" and not by_guest:
        if not item.portion_name or not item.portion_price:
            raise Problem(422, "no_portion", f"Name the portion of {dish} and its price.")
        return {"name": f"{dish.name}, {item.portion_name}"[:120], "unit_price": item.portion_price}
    return {"name": dish.name, "unit_price": dish.price}


def meal_parts(meal, picks):
    """The dishes that come with a set meal: all of them, or what the guest picked."""
    parts = list(meal.parts.all())
    if meal.picks_min is None:
        return [(part.dish, part.quantity) for part in parts]
    by_dish, tally = {part.dish_id: part.dish for part in parts}, Counter(picks)
    if not set(tally) <= set(by_dish):
        raise Problem(409, "bad_picks", f"The choices for {meal} have changed. Choose them again.")
    if not meal.picks_min <= len(picks) <= meal.picks_max:
        wanted = meal.picks_min if meal.picks_min == meal.picks_max else f"{meal.picks_min} to {meal.picks_max}"
        raise Problem(422, "bad_picks", f"{meal}: choose {wanted} dishes.")
    return [(by_dish[dish_id], count) for dish_id, count in tally.items()]


def can_have(dish, by_guest, now):
    """Whether it can be ordered at all: on the menu, and for guests also in its hours."""
    if not dish.is_active:
        return False
    return not by_guest or (dish.category.is_active and dish.category.for_guests)


def is_on(dish, by_guest, now):
    return dish.is_available and (not by_guest or (dish.is_served(now) and dish.category.is_served(now)))


def priced_lines(items, by_guest=False, price=None, prices=None):
    """Checks the wanted dishes and copies their names and prices. The lines still need an order and a ticket. `price` can change each price.
    `prices` is the list of a device that sold without a connection, see offline/models.py."""
    wanted = {item.dish_id for item in items}
    wanted |= set(MealPart.objects.filter(meal__in=wanted).values_list("dish", flat=True))
    # The dishes are locked, so one cannot be marked sold out between this check and the ticket.
    dishes = {
        dish.id: dish
        for dish in Dish.objects.select_for_update(of=("self",), no_key=True)
        .filter(id__in=wanted)
        .order_by("id")
        .select_related("category", "course")
        .prefetch_related("option_groups__options", "shared_groups__options", "parts__dish__course")
    }
    if prices:
        prices.put_on(dishes.values())
    courses = {course.id: course for course in Course.objects.filter(is_active=True)}
    now = timezone.localtime()
    lines, sold_out = [], []
    for item in items:
        dish = dishes.get(item.dish_id)
        if not dish or not can_have(dish, by_guest, now):
            raise Problem(409, "dish_gone", "A dish in this order is no longer on the menu. Remove it and try again.")
        inside = meal_parts(dish, item.picks) if dish.is_meal else []
        off = [
            one.name
            for one in (dish, *(dishes[part.id] for part, _ in inside))
            if not (one.is_available if one is not dish else is_on(one, by_guest, now))
        ]
        if off:
            sold_out += off
            continue
        options, portion = price_options(dish, item.options), price_portion(dish, item, by_guest)
        if price:
            portion["unit_price"] = price(portion["unit_price"])
            options = [{**option, "price": price(option["price"], is_option=True)} for option in options]
        portion["unit_price"] += sum(option["price"] for option in options)
        course = courses.get(dish.course_id if item.course_id is None else item.course_id)
        line = OrderLine(
            dish=dish, food_type=dish.food_type, options=options + [{"name": f"{count} × {part}" if count > 1 else part.name, "price": 0} for part, count in inside],
            quantity=item.quantity, note=item.note, seat=None if by_guest else item.seat, is_meal=dish.is_meal, course=None if dish.is_meal else course, **portion,
        )  # fmt: skip
        line.inside = [
            OrderLine(
                dish=part, name=part.name, food_type=part.food_type, unit_price=0, quantity=count * item.quantity, note=item.note,
                course=courses.get(part.course_id if item.course_id is None else item.course_id),
            )
            for part, count in inside
        ]  # fmt: skip
        lines.append(line)
    if sold_out:
        raise Problem(409, "sold_out", f"Sold out: {', '.join(sorted(set(sold_out)))}. Remove it and send again.")
    return lines


# ---------------------------------------------------------------- sending


@transaction.atomic
def send_to_kitchen(request, order_id, *, key, items, is_priority=False, hold=False, due_at=None, allergies=None):
    order = order_to_change(request.user, order_id)
    if Ticket.objects.filter(key=key, order=order).exists():
        return order
    refuse_if_billed(order)
    if order.source == Order.Source.PLATFORM:
        raise Problem(409, "app_order", "This order came from a delivery app. What is added has to be ordered there.")
    check_time(due_at)
    at_seats = {str(item.seat): item.allergy for item in items if item.seat and item.allergy}
    if allergies is not None or at_seats:
        write_allergies(order, {**(order.allergies if allergies is None else allergies), **at_seats})
    lines = priced_lines(items)
    for line, item in zip(lines, items, strict=True):
        line.allergy = with_own(allergy_of(order, line.seat), "" if item.seat else item.allergy)
    waits_for = Wait.TIME if due_at else Wait.HOLD if hold else ""
    new_ticket(order, lines, key=key, is_priority=is_priority, sent_by=request.user, waits_for=waits_for, due_at=due_at)
    return order


def allergy_of(order, seat):
    """What the kitchen must know about a dish: the note for its seat and the one for the whole table."""
    notes = [order.allergies.get(str(seat), "") if seat else "", order.allergies.get("", "")]
    return ". ".join(note for note in dict.fromkeys(notes) if note)[:500]


def with_own(note, own):
    """The note for a seat or the table, and what was written on this one dish."""
    return ". ".join(filter(None, [note, own]))[:500]


def write_allergies(order, notes):
    """Allergies for the table or for a seat. Dishes that are already ordered get the new note too."""
    notes = {str(key): text for key, text in notes.items() if text}
    if notes == order.allergies:
        return
    lines = [(line, line.allergy.removeprefix(allergy_of(order, line.seat)).removeprefix(". ")) for line in order.lines.exclude(status=S.CANCELLED)]
    order.allergies = notes
    order.save(update_fields=["allergies"])
    for line, own in lines:
        if line.allergy != with_own(allergy_of(order, line.seat), own):
            line.allergy = with_own(allergy_of(order, line.seat), own)
            line.save(update_fields=["allergy"])


@transaction.atomic
def change_allergies(request, order_id, notes):
    order = order_to_change(request.user, order_id)
    write_allergies(order, notes)
    return order


@transaction.atomic
def change_details(request, order_id, fields):
    order = order_to_change(request.user, order_id)
    refuse_if_billed(order)
    changed = {name: value for name, value in fields.items() if value != getattr(order, name)}
    if changed:
        for name, value in changed.items():
            setattr(order, name, value)
        order.save(update_fields=list(changed))
        record(request, "order_details_changed", subject=order)
    return order


@transaction.atomic
def serve(request, order_id, line_ids=None):
    order = order_to_change(request.user, order_id)
    ready = order.lines.filter(status=S.READY)
    if line_ids is not None:
        ready = ready.filter(Q(id__in=line_ids) | Q(part_of__in=line_ids))
    ready.update(status=S.SERVED, served_at=timezone.now())
    follow_meals(order)
    close_if_finished(order)
    return order


def close_if_finished(order):
    """An order that is paid, or that a known guest pays later, ends by itself once the kitchen owes it nothing. That frees the table."""
    if order.status != Order.Status.OPEN:
        return
    if not order.is_paid and not order.bills.filter(status="issued", on_account_at__isnull=False).exists():
        return
    waiting = order.lines.filter(status__in=[S.WAITING, *IN_KITCHEN, *([] if order.table_id else [S.READY])])
    if waiting.exists():
        return
    now = timezone.now()
    if order.lines.filter(status=S.READY).update(status=S.SERVED, served_at=now):
        follow_meals(order)
    order.status, order.closed_at = Order.Status.CLOSED, now
    order.save(update_fields=["status", "closed_at"])


def was_sent(lines):
    """Whether the kitchen has any of it. What still waits can be taken off without asking anyone."""
    return lines.exclude(ticket__number=None).exists() or OrderLine.objects.filter(part_of__in=lines).exclude(ticket__number=None).exists()


def cancel_lines(request, order, wanted, reason, actor=None):
    """Takes dishes off an order after they went to the kitchen. The caller has checked who may do this.

    `wanted` maps line ids to quantities. A part of a line becomes its own cancelled line, so nothing disappears.
    """
    actor = actor or request.user
    refuse_if_billed(order)
    lines = {line.id: line for line in order.lines.exclude(status=S.CANCELLED).filter(id__in=wanted, part_of=None)}
    if set(lines) != set(wanted):
        raise Problem(409, "line_gone", "Some of these dishes are already cancelled. Look at the order again.")
    take_off(lines, wanted, actor, reason)
    record(
        request, "dishes_cancelled", actor=actor, subject=order, reason=reason,
        dishes=", ".join(f"{quantity} × {lines[line_id].name}" for line_id, quantity in wanted.items()),
    )  # fmt: skip


def take_off(lines, wanted, actor, reason, refused=False):
    """Cancels parts of lines. The dishes of a set meal go with it."""
    from devices.printing import IN_KITCHEN, dishes_are_gone

    in_kitchen = []
    cancelled = {"status": S.CANCELLED, "cancelled_by": actor, "cancel_reason": reason, "refused": refused}
    for line_id, quantity in wanted.items():
        gone = take_part(lines[line_id], quantity)
        for one in [gone, *gone.parts.all()]:
            if one.status in IN_KITCHEN and not one.is_meal:
                in_kitchen.append(one)
            for field, value in cancelled.items():
                setattr(one, field, value)
            one.save()
    if not refused:  # what the kitchen refused itself needs no paper
        dishes_are_gone(in_kitchen)


def take_part(line, quantity):
    """The line with just this many dishes. When some are left, they stay on the old line and a new one is made."""
    if quantity > line.quantity:
        raise Problem(409, "too_many", f"Only {line.quantity} × {line.name} left on this order.")
    if quantity == line.quantity:
        return line
    parts, whole = list(line.parts.all()), line.quantity
    left, line.quantity = whole - quantity, whole - quantity
    line.save(update_fields=["quantity"])
    taken = copy_of(line, quantity)
    for part in parts:
        each = part.quantity // whole
        part.quantity = each * left
        part.save(update_fields=["quantity"])
        copy_of(part, each * quantity, part_of=taken)
    return taken


def copy_of(line, quantity, **fields):
    line = OrderLine.objects.get(pk=line.pk)
    line.pk, line._state.adding, line.quantity = None, True, quantity
    for field, value in fields.items():
        setattr(line, field, value)
    line.save()
    return line


@transaction.atomic
def cancel_order(request, order_id, reason):
    order = order_to_change(request.user, order_id)
    refuse_if_billed(order)
    live = {line.id: line.quantity for line in order.lines.filter(part_of=None).exclude(status=S.CANCELLED)}
    if live:
        if not request.user.can("manage_orders") and was_sent(order.lines.filter(id__in=live)):
            raise Problem(403, "already_sent", "The kitchen already has this order. Ask a Manager to cancel it.")
        if len(reason) < 3:
            raise Problem(422, "no_reason", "Say why.", {"reason": "At least 3 letters."})
        cancel_lines(request, order, live, reason)
    end_order(order, Order.Ended.STAFF, reason)
    record(request, "order_cancelled", subject=order, reason=reason)
    return order


def end_if_empty(request, order, reason):
    """The dishes of an order nobody wants any more are cancelled; now the order goes too."""
    if order.status == Order.Status.OPEN and not order.lines.exclude(status=S.CANCELLED).exists():
        end_order(order, Order.Ended.STAFF, reason)
        record(request, "order_cancelled", subject=order, reason=reason)


def occupy(request, table):
    """Guests sit down before anybody ordered: an order without dishes, for whoever looks after the table."""
    order = table.orders.filter(status=Order.Status.OPEN).order_by("id").first()
    if order:
        return order
    end_hold(table)
    keeper = table.waiter if table.waiter and table.waiter.is_active and table.waiter.can("take_orders") else request.user
    waiter = keeper if keeper.role in CAN_ANSWER else None
    return Order.objects.create(key=uuid4(), kind=Order.Kind.DINE_IN, table=table, waiter=waiter, opened_by=request.user, day=Restaurant.current().day_of())


def end_empty_orders(request, table):
    """The table is free again. An order with dishes, or with a bill, has to be paid or cancelled first."""
    for order in Order.objects.select_for_update(of=("self",)).filter(table=table, status=Order.Status.OPEN).order_by("id"):
        end_if_empty(request, order, "Table set free")
        if order.status == Order.Status.OPEN:
            raise Problem(409, "table_busy", f"This table has an open bill (#{order.number}) - pay or cancel it first.")


def end_order(order, how, reason, actor=None):
    """Cancels what is left of an order. The caller has checked who may do this, and that nothing is billed or paid."""
    page = order.online_payments.filter(status="open").first()
    if page:  # or a guest pays for an order that is cancelled
        from money.online import close_page

        close_page(page)
        if page.status in ("paid", "odd"):
            raise Problem(409, "already_paid", "This order is paid. Give the money back first.")
    left = {line.id: line for line in order.lines.filter(part_of=None).exclude(status=S.CANCELLED)}
    take_off(left, {line.id: line.quantity for line in left.values()}, actor, reason)
    order.status, order.closed_at, order.cancel_reason, order.ended = Order.Status.CANCELLED, timezone.now(), reason, how
    order.save(update_fields=["status", "closed_at", "cancel_reason", "ended"])


@transaction.atomic
def give_to_waiter(request, order_id, waiter_id, reason):
    return hand_over(request, order_to_change(request.user, order_id), waiter_id, reason)


def hand_over(request, order, waiter_id, reason=""):
    waiter, before = waiter_for(waiter_id), order.waiter
    if waiter != before:
        was, order.waiter = order.answerer, waiter
        order.save(update_fields=["waiter"])
        record(request, "order_reassigned", subject=order, waiter=[was, waiter.full_name], **({"reason": reason} if reason else {}))
    return order


@transaction.atomic
def move_to_table(request, order_id, table_id):
    return put_at_table(request, order_to_change(request.user, order_id), table_id)


def put_at_table(request, order, table_id):
    if order.kind != Order.Kind.DINE_IN:
        raise Problem(409, "no_table_needed", "A takeaway has no table.")
    before, order.table = str(order), free_table(table_id)
    end_hold(order.table)
    order.save(update_fields=["table"])
    # Bills that were split off sit at the same table.
    Order.objects.filter(split_from=order, status=Order.Status.OPEN).update(table=order.table)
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


@transaction.atomic
def answer_call(request, order_id, what):
    """Somebody went to the table that asked for a waiter, or for the bill."""
    order = order_to_change(request.user, order_id)
    field = {"waiter": "waiter_called_at", "bill": "bill_asked_at"}[what]
    setattr(order, field, None)
    order.save(update_fields=[field])
    return order


OF = {  # ways to look for orders by what they are
    "dine_in": Q(kind=Order.Kind.DINE_IN),
    "takeaway": Q(kind=Order.Kind.TAKEAWAY),
    "online": Order.ONLINE,
    "staff": ~Order.ONLINE,
}


def search_orders(user, *, status="", of="", waiter=None, table=None, since=None, until=None, text=""):
    orders = visible_orders(user)
    if of:
        orders = orders.filter(OF[of])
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
        orders = orders.filter(Q(guest_name__icontains=text) | Q(table__name__iexact=text) | Q(number__icontains=text.lstrip("#")))
    return orders.select_related("table", "waiter").prefetch_related("lines__ticket")
