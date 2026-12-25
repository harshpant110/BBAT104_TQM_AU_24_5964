"""Tickets: what the kitchen gets, when it gets it, and what it says back.

A ticket that waits (for staff, a payment, its course or its time) has no number and the kitchen does not see it.
Once it is let through, it is divided: one ticket for each station, and the later courses wait on tickets of their own.
"""

import uuid
from collections import defaultdict
from datetime import timedelta

from django.db import transaction
from django.db.models import Count, F, Max, Sum
from django.db.models.functions import ExtractHour
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people.access import Problem
from people.audit import record
from restaurant.models import Restaurant, next_number
from restroflow.clock import each

from .models import Order, OrderLine, Ticket, TicketTalk

S = OrderLine.Status
Wait = Ticket.Wait
STEPS = [S.NEW, S.ACCEPTED, S.COOKING, S.READY]  # what the kitchen can set, in order
IN_KITCHEN = [S.NEW, S.ACCEPTED, S.COOKING]
HELD = [Wait.COURSE, Wait.HOLD, Wait.TIME]  # what staff hold back
SOONEST = timedelta(minutes=10)  # a planned order needs at least this much time


def new_ticket(order, lines, *, key, is_priority=False, sent_by=None, waits_for="", due_at=None):
    """Puts priced lines on a ticket and lets it through, unless it has to wait. The caller holds the order."""
    ticket = Ticket.objects.create(
        order=order, key=key, day=Restaurant.current().day_of(), waits_for=waits_for, due_at=due_at, is_priority=is_priority, sent_by=sent_by
    )
    for line in lines:
        line.order, line.ticket, line.status = order, ticket, S.WAITING
    OrderLine.objects.bulk_create(lines)
    parts = [part for line in lines for part in getattr(line, "inside", ())]
    for line in lines:
        for part in getattr(line, "inside", ()):
            part.order, part.ticket, part.status, part.part_of = order, ticket, S.WAITING, line
            part.seat, part.allergy = line.seat, line.allergy
    OrderLine.objects.bulk_create(parts)
    if order.bill_asked_at:
        order.bill_asked_at = None  # the guests ordered more
        order.save(update_fields=["bill_asked_at"])
    if not waits_for:
        let_through(ticket)
    return ticket


def course_reached(order):
    """The furthest course the kitchen already has, by its place in the row of courses."""
    return order.lines.exclude(ticket__number=None).aggregate(at=Max("course__position"))["at"]


def let_through(ticket):
    """A ticket goes to the kitchen: now it gets its number, and its time starts."""
    from devices.printing import ticket_is_in

    order, was = ticket.order, ticket.waits_for
    counter = Restaurant.current().no_kitchen
    lines = list(ticket.lines.filter(status=S.WAITING, is_meal=False).select_related("course", "dish"))
    if not counter and was != Wait.COURSE:
        reached = course_reached(order)
        if reached is None:
            reached = min((line.course.position for line in lines if line.course), default=0)
        for course, later in grouped(lines, lambda line: line.course if line.course and line.course.position > reached else None):
            if course:
                put_aside(ticket, course, later)
        lines = [line for line in lines if not (line.course and line.course.position > reached)]
    now, day = timezone.now(), Restaurant.current().day_of()
    if not lines:  # all of it is for later. The empty ticket stays, so the same tap twice is still known.
        ticket.waits_for = ""
        ticket.save(update_fields=["waits_for"])
    for number, (station, its_lines) in enumerate(grouped(lines, lambda line: None if counter else line.dish.station_id)):
        one = ticket if not number else Ticket(
            order=order, key=uuid.uuid5(uuid.UUID(str(ticket.key)), f"station {station}"), course=ticket.course, is_priority=ticket.is_priority, sent_by=ticket.sent_by
        )  # fmt: skip
        one.day, one.number, one.waits_for, one.sent_at, one.station_id = day, next_number(f"ticket {day}"), "", now, station
        one.save()
        done = {"status": S.NEW}
        if counter:  # nobody cooks it on a screen. What a guest ordered alone still has to be handed over.
            done = {"status": S.READY} if order.source != Order.Source.STAFF else {"status": S.SERVED, "served_at": now}
        OrderLine.objects.filter(id__in=[line.id for line in its_lines]).update(ticket=one, **done)
        if not counter:
            ticket_is_in(one)
    for meal in ticket.lines.filter(is_meal=True).prefetch_related("parts"):
        if meal.parts.all():
            meal.ticket_id = meal.parts.all()[0].ticket_id
            meal.save(update_fields=["ticket"])
    follow_meals(order)


def grouped(lines, by):
    groups = defaultdict(list)
    for line in lines:
        groups[by(line)].append(line)
    return list(groups.items())


def put_aside(ticket, course, lines):
    """Dishes of a later course wait together on one ticket until the waiter lets them go."""
    waiting = Ticket.objects.filter(order=ticket.order, waits_for=Wait.COURSE, course=course).first()
    waiting = waiting or Ticket.objects.create(
        order=ticket.order, key=uuid.uuid5(uuid.UUID(str(ticket.key)), f"course {course.id}"), day=ticket.day, waits_for=Wait.COURSE,
        course=course, is_priority=ticket.is_priority, sent_by=ticket.sent_by,
    )  # fmt: skip
    OrderLine.objects.filter(id__in=[line.id for line in lines]).update(ticket=waiting)


def follow_meals(order):
    """A set meal is as far as the dish in it that is least far."""
    ranks = [S.WAITING, *STEPS, S.SERVED]
    for meal in order.lines.filter(is_meal=True).exclude(status=S.CANCELLED).prefetch_related("parts"):
        states = [part.status for part in meal.parts.all() if part.status != S.CANCELLED]
        state = min(states, key=ranks.index) if states else S.CANCELLED
        if state != meal.status:
            meal.status = state
            meal.save(update_fields=["status"])


@transaction.atomic
def release(request, ticket_id):
    """The waiter lets a held, planned or later course go to the kitchen now."""
    ticket = held_ticket(request, ticket_id)
    let_go(ticket)
    return ticket.order


def let_go(ticket):
    """Without a kitchen, a planned order that is paid already ends here."""
    from .orders import close_if_finished

    let_through(ticket)
    close_if_finished(ticket.order)


def held_ticket(request, ticket_id):
    from .orders import order_to_change

    order = order_to_change(request.user, get_object_or_404(Ticket, pk=ticket_id).order_id)
    ticket = Ticket.objects.select_for_update(of=("self",)).filter(pk=ticket_id, order=order).first()
    if not ticket or ticket.waits_for not in HELD:
        raise Problem(409, "already_sent", "The kitchen already has this.")
    return ticket


@transaction.atomic
def plan(request, ticket_id, due_at):
    """Another time for a ticket that waits, or no time: then it waits until someone lets it go."""
    ticket = held_ticket(request, ticket_id)
    check_time(due_at)
    ticket.waits_for, ticket.due_at = Wait.TIME if due_at else Wait.HOLD, due_at
    ticket.save(update_fields=["waits_for", "due_at"])
    return ticket.order


def check_time(due_at):
    if due_at and not timezone.now() + SOONEST <= due_at <= timezone.now() + timedelta(days=30):
        raise Problem(422, "bad_time", "Choose a time at least 10 minutes from now.", {"due_at": "At least 10 minutes from now."})


def send_due():
    """Planned tickets whose time has come. Run by the clock."""
    return each(Ticket.objects.filter(waits_for=Wait.TIME, due_at__lte=timezone.now(), order__status="open"), send_one)


@transaction.atomic
def send_one(ticket_id):
    order = Order.objects.select_for_update(of=("self",)).get(tickets=ticket_id)
    ticket = Ticket.objects.select_for_update(of=("self",)).filter(pk=ticket_id, waits_for=Wait.TIME).first()
    if not ticket or order.status != Order.Status.OPEN:
        return False
    ticket.order = order
    let_go(ticket)
    return True


# ---------------------------------------------------------------- work in the kitchen


def lock_orders_of(lines):
    """A ticket can hold dishes of two bills after a split. Locked in one fixed order, like everywhere."""
    ids = sorted({line.order_id for line in lines})
    return list(Order.objects.select_for_update(of=("self",)).filter(id__in=ids).order_by("id"))


def move_lines(lines, to):
    """Kitchen progress. Served and cancelled lines stay as they are."""
    now = timezone.now()
    for line in lines:
        if line.status in STEPS and line.status != to:
            line.status = to
            line.ready_at = now if to == S.READY else None
            line.save(update_fields=["status", "ready_at"])
    Ticket.objects.filter(id__in={line.ticket_id for line in lines}, on_hold=True).update(on_hold=False)  # someone works on it again
    for order in {line.order_id: line.order for line in lines}.values():
        follow_meals(order)


KEPT = [Wait.COURSE, Wait.HOLD]  # what the kitchen sees before its time, and may begin by itself


@transaction.atomic
def fire(ticket_id, to):
    """The kitchen begins with a later course, or with what the waiter held back."""
    order = Order.objects.select_for_update(of=("self",)).filter(tickets=ticket_id, status="open").first()
    ticket = order and Ticket.objects.select_for_update(of=("self",)).filter(pk=ticket_id, waits_for__in=KEPT).first()
    if not ticket:
        return
    ticket.order = order
    lines = list(ticket.lines.filter(is_meal=False).values_list("id", flat=True))
    let_through(ticket)
    move_lines(OrderLine.objects.filter(id__in=lines), to)


@transaction.atomic
def mark(ticket_id, **marks):
    """The kitchen puts a ticket first, or sets it aside for a while."""
    lock_orders_of(OrderLine.objects.filter(ticket_id=ticket_id))
    ticket = get_object_or_404(Ticket.objects.select_for_update(of=("self",)).filter(waits_for__in=["", *KEPT]), pk=ticket_id)
    if not ticket.lines.filter(status__in=[S.WAITING, *STEPS]).exists():
        raise Problem(409, "already_done", "This ticket is already finished.")
    for name, value in marks.items():
        setattr(ticket, name, value)
    ticket.save(update_fields=list(marks))


@transaction.atomic
def hand_out(ticket_id):
    """What is ready on a ticket goes to the guests, where the kitchen brings it out itself."""
    from .orders import close_if_finished

    orders = lock_orders_of(OrderLine.objects.filter(ticket_id=ticket_id))
    if not OrderLine.objects.filter(ticket_id=ticket_id, status=S.READY).update(status=S.SERVED, served_at=timezone.now()):
        raise Problem(409, "nothing_ready", "Nothing on this ticket is ready.")
    for order in orders:
        follow_meals(order)
        close_if_finished(order)


def performance(since, until=None):
    """How long tickets took in these days, for the whole kitchen and for each station, and how many were late."""
    target = Restaurant.current().kitchen_target_minutes
    took = Max("lines__ready_at") - F("sent_at")
    rows = Ticket.objects.filter(day__range=(since, until or since)).exclude(number=None).annotate(took=took).exclude(took=None)
    stations = defaultdict(list)
    for ticket in rows.select_related("station"):
        stations[ticket.station].append(ticket.took.total_seconds() / 60)

    def sums(minutes, target):
        return {"tickets": len(minutes), "minutes": round(sum(minutes) / len(minutes), 1), "late": sum(m > target for m in minutes)}

    everything = [m for minutes in stations.values() for m in minutes]
    return {
        "all": sums(everything, target) if everything else None,
        "stations": [
            {"name": station.name if station else "Other", "target_minutes": (station and station.target_minutes) or target,
             **sums(minutes, (station and station.target_minutes) or target)}
            for station, minutes in stations.items()
        ],
    }  # fmt: skip


def plates(since, until):
    """The dishes the kitchen got in these days. A set meal is its dishes, because those are cooked."""
    lines = OrderLine.objects.filter(ticket__day__range=(since, until), ticket__number__isnull=False, is_meal=False)
    return lines.exclude(status=S.CANCELLED)


def report(since, until):
    """What was cooked, how often each dish was wanted, and when the kitchen was busy."""
    count = {"plates": Sum("quantity"), "tickets": Count("ticket", distinct=True)}
    found = plates(since, until)
    dishes = found.values("dish", "dish__name", "dish__category__name").order_by().annotate(**count, portions=Sum(F("share") * F("quantity")))
    return {
        "dishes": sorted(
            ({"dish_id": d["dish"], "dish": d["dish__name"], "category": d["dish__category__name"], "plates": d["plates"], "portions": d["portions"], "tickets": d["tickets"]} for d in dishes),
            key=lambda row: (-row["plates"], row["dish"]),
        ),
        "days": [{"day": d["ticket__day"], "plates": d["plates"], "tickets": d["tickets"]} for d in found.values("ticket__day").order_by("ticket__day").annotate(**count)],
        "hours": [{"hour": h["hour"], "plates": h["plates"], "tickets": h["tickets"]}
                  for h in found.annotate(hour=ExtractHour("ticket__sent_at")).values("hour").order_by("hour").annotate(**count)],
        "refused": OrderLine.objects.filter(ticket__day__range=(since, until), refused=True).aggregate(n=Sum("quantity"))["n"] or 0,
        "performance": performance(since, until),
    }  # fmt: skip


@transaction.atomic
def refuse(request, ticket_id, reason, sure=False):
    """The kitchen cannot make a ticket. The dishes come off the bill, and the ticket stays in the records."""
    from .orders import end_order, take_off

    ticket = get_object_or_404(Ticket.objects.filter(waits_for__in=["", *KEPT]), pk=ticket_id)
    orders = lock_orders_of(ticket.lines.all())
    lines = list(ticket.lines.exclude(status__in=[S.CANCELLED, S.SERVED]))
    if not lines:
        raise Problem(409, "already_done", "This ticket is already finished.")
    if any(order.is_billed or order.online_payments.filter(status__in=["open", "paid", "odd"]).exists() for order in orders):
        raise Problem(409, "already_billed", "The guests already have the bill, or have paid. Ask a Manager.")
    if any(line.status in (S.COOKING, S.READY) for line in lines):
        if not request.user.can("manage_orders"):
            raise Problem(403, "already_cooking", "Cooking has begun. Ask a Manager to cancel it.")
        if not sure:
            raise Problem(409, "food_wasted", "Cooking has begun, so this food is wasted. Confirm that you want this.")
    # A set meal is refused as a whole when one of its dishes cannot be made.
    wanted = {line.part_of_id or line.id: line for line in lines}
    whole = {line.id: line for line in OrderLine.objects.filter(id__in=wanted).exclude(status=S.CANCELLED)}
    take_off(whole, {i: line.quantity for i, line in whole.items()}, request.user, reason, refused=True)
    for order in orders:
        record(request, "ticket_refused", subject=f"KOT {ticket.number or 'on hold'}, {order.place}", reason=reason)
        if not order.lines.exclude(status=S.CANCELLED).exists():
            end_order(order, Order.Ended.STAFF, reason, actor=request.user)
    return ticket


@transaction.atomic
def talk(request, ticket_id, kind, text):
    """The kitchen asks or warns, or the waiter wants something changed."""
    ticket = get_object_or_404(Ticket.objects.exclude(number=None).select_related("order"), pk=ticket_id)
    from_kitchen = kind != TicketTalk.Kind.CHANGE
    if from_kitchen != request.user.can("work_kitchen") and not request.user.can("manage_orders"):
        raise Problem(403, "not_allowed", "Your role does not allow this.")
    if not from_kitchen:
        from .orders import order_to_change

        order_to_change(request.user, ticket.order_id)
    return TicketTalk.objects.create(ticket=ticket, kind=kind, text=text, by=request.user)


@transaction.atomic
def answer(request, talk_id, text):
    row = get_object_or_404(TicketTalk.objects.select_for_update(of=("self",)).select_related("ticket"), pk=talk_id)
    if row.answered_at:
        raise Problem(409, "already_answered", "Someone has already answered this.")
    kitchen = request.user.can("work_kitchen")
    if row.kind == TicketTalk.Kind.QUESTION:
        from .orders import order_to_change

        order_to_change(request.user, row.ticket.order_id)
    elif not kitchen:
        raise Problem(403, "not_allowed", "The kitchen answers this.")
    row.answer, row.answered_by, row.answered_at = text, request.user, timezone.now()
    row.save(update_fields=["answer", "answered_by", "answered_at"])
    return row
