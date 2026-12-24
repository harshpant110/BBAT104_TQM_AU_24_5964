"""The floor: tables and their states, floor plans, and the waiting list."""

from collections import Counter as Tally
from collections import defaultdict
from typing import Annotated, Literal
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import OuterRef, Subquery
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field, StringConstraints

from people.access import Problem, needs
from people.audit import changes, record
from people.fields import Limited, Name, Phone
from people.models import Staff
from people.permissions import Role

from . import kitchen
from . import orders as rules
from .bookings import HOLDS, is_held, next_bookings
from .models import Layout, Order, OrderLine, Table, Waiting

router = Router()
S = OrderLine.Status


def person(staff):
    return {"id": staff.id, "name": staff.full_name} if staff else None


def progress(order):
    """How many plates are at each step. A set meal counts by the dishes in it. "waiting" is what guests ordered and
    nobody accepted yet, "later" is what staff hold back or planned."""
    tally = Tally()
    for line in order.lines.all():
        if line.status != S.CANCELLED and not line.is_meal:
            step = "kitchen" if line.status in rules.IN_KITCHEN else str(line.status)
            tally["later" if step == "waiting" and line.ticket.waits_for in kitchen.HELD else step] += line.quantity
    return {step: tally[step] for step in ("waiting", "later", "kitchen", "ready", "served")}


def total(order):
    """Dishes only, before discounts and GST. The bill works out the rest."""
    return sum(line.amount for line in order.lines.all() if line.status != S.CANCELLED)


# ---------------------------------------------------------------- tables


def brief(order):
    lines = order.lines.all()
    moments = [order.opened_at, order.bill_asked_at, order.waiter_called_at, *(line.ticket.sent_at for line in lines), *(line.served_at for line in lines)]
    return {
        "id": order.id, "guests": order.guests, "opened_at": order.opened_at, "progress": progress(order), "total": total(order),
        "bill_asked": bool(order.bill_asked_at), "is_billed": order.is_billed, "is_paid": order.is_paid, "called_at": order.waiter_called_at,
        "opened_by": order.opened_by.full_name if order.opened_by else "", "last_at": max(moment for moment in moments if moment),
    }  # fmt: skip


@router.get("/tables", auth=needs("take_orders", "watch_service", "manage_tables"))
def list_tables(request):
    user, now, booked = request.user, timezone.now(), next_bookings()
    at_table = defaultdict(list)  # after a split, a table has several orders
    for order in Order.objects.filter(status="open", table__isnull=False).order_by("id").select_related("opened_by").prefetch_related("lines__ticket"):
        at_table[order.table_id].append(order)
    mine = set(rules.visible_orders(user).filter(status="open", table__isnull=False).values_list("id", flat=True))
    last = Order.objects.filter(table=OuterRef("pk"), status="closed").order_by("-id").values("closed_at")[:1]
    tables = []
    for table in Table.objects.filter(is_active=True).select_related("waiter").annotate(freed_at=Subquery(last)):
        orders, booking = at_table[table.id], booked.get(table.id)
        held = booking and is_held(booking)
        if table.hold == "blocked" or (table.hold and not orders):
            state, since = table.hold, table.held_at
        elif orders:
            state, since = "busy", orders[0].opened_at
        else:
            state, since = "booked" if held else "free", max(filter(None, (table.freed_at, table.held_at)), default=None)
        own = [brief(order) for order in orders if order.id in mine]
        tables.append(
            {
                "id": table.id, "name": table.name, "section": table.section, "seats": table.seats, "notes": table.notes,
                "state": state, "since": since, "hold_note": table.hold_note, "waiter": person(table.waiter), "is_mine": table.waiter_id == user.id,
                # Someone else's order shows only as "busy".
                "order": own[0] if own else None, "more_orders": own[1:],
                "booking": booking and {"id": booking.id, "starts_at": booking.starts_at, "guests": booking.guests, "status": booking.status},
            }
        )  # fmt: skip
    plans = {plan.section: {"name": plan.name, "places": plan.places} for plan in Layout.objects.filter(is_current=True)}
    return {"now": now, "tables": tables, "plans": plans, "waiting": Waiting.objects.filter(status="waiting").count()}


class TableIn(Schema):
    name: Limited(20, 1)
    section: Limited(40) = ""
    seats: Annotated[int, Field(ge=1, le=100)]
    notes: Limited(200) = ""


def save_table(request, table, data, action):
    before = {field: getattr(table, field) for field in data.dict()} if table.pk else {}
    for field, value in data.dict().items():
        setattr(table, field, value)
    try:
        with transaction.atomic():
            table.save()
    except IntegrityError:
        raise Problem(409, "name_taken", "There is already a table with this name.", {"name": "Already used."}) from None
    record(request, action, subject=table, **(changes(before, data.dict()) if before else data.dict()))
    return list_tables(request)


def table_to_change(table_id):
    return get_object_or_404(Table.objects.select_for_update(of=("self",)), pk=table_id, is_active=True)


@router.post("/tables", auth=needs("manage_tables"))
@transaction.atomic
def add_table(request, data: TableIn):
    return save_table(request, Table(), data, "table_added")


@router.put("/tables/{int:table_id}", auth=needs("manage_tables"))
@transaction.atomic
def change_table(request, table_id: int, data: TableIn):
    return save_table(request, table_to_change(table_id), data, "table_changed")


def take_away(table):
    refuse_if_busy(table)
    if table.bookings.filter(status__in=HOLDS, starts_at__gt=timezone.now()).exists():
        raise Problem(409, "table_booked", f"{table} has bookings. Move them to another table first.")
    table.is_active = False
    table.save(update_fields=["is_active"])


@router.post("/tables/{int:table_id}/remove", auth=needs("manage_tables"))
@transaction.atomic
def remove_table(request, table_id: int):
    table = table_to_change(table_id)
    take_away(table)
    record(request, "table_removed", subject=table)
    return list_tables(request)


def refuse_if_busy(table):
    if table.orders.filter(status="open").exists():
        raise Problem(409, "table_busy", f"{table} has an open order. Finish or move it first.")


class ManyIn(Schema):
    prefix: Limited(14) = ""
    first: Annotated[int, Field(ge=0, le=9999)] = 1
    count: Annotated[int, Field(ge=1, le=100)]
    section: Limited(40) = ""
    seats: Annotated[int, Field(ge=1, le=100)]


@router.post("/tables/many", auth=needs("manage_tables"))
@transaction.atomic
def add_many_tables(request, data: ManyIn):
    names = [f"{data.prefix}{number}" for number in range(data.first, data.first + data.count)]
    taken = {name.lower() for name in Table.objects.filter(is_active=True).values_list("name", flat=True)} & {name.lower() for name in names}
    if taken:
        raise Problem(409, "name_taken", f"These names are already used: {', '.join(sorted(taken))}.", {"first": "Choose another number."})
    Table.objects.bulk_create(Table(name=name, section=data.section, seats=data.seats) for name in names)
    record(request, "table_added", subject=f"{len(names)} tables", names=f"{names[0]} to {names[-1]}", section=data.section, seats=data.seats)
    return list_tables(request)


class ChangeManyIn(Schema):
    ids: list[int] = Field(min_length=1, max_length=500)
    section: Limited(40) | None = None
    seats: Annotated[int, Field(ge=1, le=100)] | None = None


def many_tables(ids):
    return list(Table.objects.select_for_update(of=("self",)).filter(id__in=ids, is_active=True).order_by("id"))


@router.put("/tables/many", auth=needs("manage_tables"))
@transaction.atomic
def change_many_tables(request, data: ChangeManyIn):
    fields = {k: v for k, v in data.dict(exclude={"ids"}).items() if v is not None}
    tables = many_tables(data.ids)
    for table in tables:
        for field, value in fields.items():
            setattr(table, field, value)
        table.save()
    record(request, "table_changed", subject=f"{len(tables)} tables", names=", ".join(t.name for t in tables), **fields)
    return list_tables(request)


class RemoveManyIn(Schema):
    ids: list[int] = Field(min_length=1, max_length=500)


@router.post("/tables/many/remove", auth=needs("manage_tables"))
@transaction.atomic
def remove_many_tables(request, data: RemoveManyIn):
    """All of them or none: one with guests or a booking stops it."""
    tables = many_tables(data.ids)
    for table in tables:
        take_away(table)
    record(request, "table_removed", subject=f"{len(tables)} tables", names=", ".join(t.name for t in tables))
    return list_tables(request)


class HoldIn(Schema):
    hold: Table.Hold | Literal[""]
    note: Limited(300) = ""


@router.post("/tables/{int:table_id}/hold", auth=needs("take_orders", "manage_tables"))
@transaction.atomic
def hold_table(request, table_id: int, data: HoldIn):
    """Marks a table by hand, or ends that. Whoever serves may say that it needs cleaning; the rest is for those who manage tables."""
    table = table_to_change(table_id)
    if table.hold == data.hold and table.hold_note == data.note:
        return list_tables(request)
    if not request.user.can("manage_tables") and {table.hold, data.hold} - {"", "cleaning"}:
        raise Problem(403, "not_allowed", "Your role does not allow this.")
    if data.hold:
        refuse_if_busy(table)
        if data.hold == "blocked" and len(data.note) < 3:
            raise Problem(422, "no_reason", "Say why.", {"note": "At least 3 letters."})
    before = table.get_hold_display()
    table.hold, table.hold_note, table.held_at = data.hold, data.note if data.hold else "", timezone.now()
    table.save(update_fields=["hold", "hold_note", "held_at"])
    if data.hold:
        record(request, "table_held", subject=table, reason=data.note, state=table.get_hold_display())
    else:
        record(request, "table_released", subject=table, state=before)
    return list_tables(request)


class AssignIn(Schema):
    table_ids: list[int] = Field(min_length=1, max_length=200)
    waiter_id: int | None


@router.post("/tables/assign", auth=needs("manage_tables"))
@transaction.atomic
def assign_tables(request, data: AssignIn):
    waiter = rules.waiter_for(data.waiter_id) if data.waiter_id else None
    tables = many_tables(data.table_ids)
    for table in tables:
        table.waiter = waiter
        table.save(update_fields=["waiter"])
    names = ", ".join(table.name for table in tables)
    record(request, "tables_assigned", subject=waiter.full_name if waiter else "Nobody", tables=names)
    return list_tables(request)


@router.get("/waiters", auth=needs("manage_tables", "manage_orders", "watch_service", "take_orders"))
def list_waiters(request):
    people = Staff.objects.filter(is_active=True, role__in=rules.CAN_ANSWER)
    return {"waiters": [{**person(p), "role": p.role} for p in people if p.can("take_orders")]}


# ---------------------------------------------------------------- floor plans


class PlaceIn(Schema):
    """Where a table stands, in steps of a grid 100 wide."""

    x: Annotated[float, Field(ge=0, le=100)]
    y: Annotated[float, Field(ge=0, le=100)]
    width: Annotated[float, Field(ge=3, le=50)] = 10
    height: Annotated[float, Field(ge=3, le=50)] = 10
    turn: Annotated[int, Field(ge=0, le=359)] = 0
    shape: Literal["square", "round", "long", "oval", "booth", "counter"] = "square"
    colour: Annotated[str, StringConstraints(pattern=r"^(#[0-9a-fA-F]{6})?$")] = ""


class LayoutIn(Schema):
    section: Limited(40) = ""
    name: Limited(60, 1)
    places: dict[int, PlaceIn] = Field(max_length=500)
    use_now: bool = False


@router.get("/layouts", auth=needs("manage_tables"))
def list_layouts(request):
    return {
        "layouts": [
            {"id": plan.id, "section": plan.section, "name": plan.name, "is_current": plan.is_current, "places": plan.places}
            for plan in Layout.objects.all()
        ]
    }


def save_layout(request, plan, data, action):
    here = set(Table.objects.filter(is_active=True, section=data.section, id__in=data.places).values_list("id", flat=True))
    plan.section, plan.name = data.section, data.name
    plan.places = {str(table_id): place.dict() for table_id, place in data.places.items() if table_id in here}
    try:
        with transaction.atomic():
            plan.save()
    except IntegrityError:
        raise Problem(409, "name_taken", "This section already has a plan with this name.", {"name": "Already used."}) from None
    if data.use_now or not Layout.objects.filter(section=plan.section, is_current=True).exists():
        put_in_use(plan)
    record(request, action, subject=plan)
    return list_layouts(request)


def put_in_use(plan):
    Layout.objects.filter(section=plan.section, is_current=True).update(is_current=False)
    plan.is_current = True
    plan.save(update_fields=["is_current"])


def layout_to_change(layout_id):
    # All plans of the section are locked, so two people cannot put two of them in use.
    section = get_object_or_404(Layout, pk=layout_id).section
    return next(plan for plan in Layout.objects.select_for_update().filter(section=section) if plan.id == layout_id)


@router.post("/layouts", auth=needs("manage_tables"))
@transaction.atomic
def add_layout(request, data: LayoutIn):
    return save_layout(request, Layout(), data, "layout_added")


@router.put("/layouts/{int:layout_id}", auth=needs("manage_tables"))
@transaction.atomic
def change_layout(request, layout_id: int, data: LayoutIn):
    plan = layout_to_change(layout_id)
    if plan.section != data.section:
        raise Problem(422, "other_section", "A plan stays in its section.")
    return save_layout(request, plan, data, "layout_changed")


@router.post("/layouts/{int:layout_id}/use", auth=needs("manage_tables"))
@transaction.atomic
def use_layout(request, layout_id: int):
    plan = layout_to_change(layout_id)
    if not plan.is_current:
        put_in_use(plan)
        record(request, "layout_used", subject=plan)
    return list_layouts(request)


@router.post("/layouts/{int:layout_id}/remove", auth=needs("manage_tables"))
@transaction.atomic
def remove_layout(request, layout_id: int):
    plan = layout_to_change(layout_id)
    if plan.is_current and Layout.objects.filter(section=plan.section).count() > 1:
        raise Problem(409, "in_use", "This plan is in use. Put another one in use first.")
    record(request, "layout_removed", subject=plan)
    plan.delete()
    return list_layouts(request)


# ---------------------------------------------------------------- the waiting list

SEATS_GUESTS = needs("take_orders", "manage_bookings")


@router.get("/waiting", auth=SEATS_GUESTS)
def list_waiting(request):
    hide = request.user.role == Role.OWNER  # the Owner never sees who the guests are
    return {
        "now": timezone.now(),
        "waiting": [
            {
                "id": w.id, "name": "" if hide else w.name, "phone": "" if hide else w.phone, "guests": w.guests,
                "promised_minutes": w.promised_minutes, "note": w.note, "came_at": w.came_at,
            }
            for w in Waiting.objects.filter(status="waiting")
        ],
    }  # fmt: skip


class WaitingIn(Schema):
    name: Name
    phone: Phone = ""
    guests: Annotated[int, Field(ge=1, le=200)]
    promised_minutes: Annotated[int, Field(ge=0, le=600)] | None = None
    note: Limited(200) = ""


@router.post("/waiting", auth=SEATS_GUESTS)
def add_waiting(request, data: WaitingIn):
    Waiting.objects.create(added_by=request.user, **data.dict())
    return list_waiting(request)


def party(waiting_id):
    return get_object_or_404(Waiting.objects.select_for_update(of=("self",)), pk=waiting_id, status="waiting")


@router.put("/waiting/{int:waiting_id}", auth=SEATS_GUESTS)
@transaction.atomic
def change_waiting(request, waiting_id: int, data: WaitingIn):
    row = party(waiting_id)
    for field, value in data.dict().items():
        setattr(row, field, value)
    row.save()
    return list_waiting(request)


@router.post("/waiting/{int:waiting_id}/left", auth=SEATS_GUESTS)
@transaction.atomic
def take_off_waiting(request, waiting_id: int):
    row = party(waiting_id)
    row.status, row.ended_at = Waiting.Status.LEFT, timezone.now()
    row.save(update_fields=["status", "ended_at"])
    return list_waiting(request)


class SeatIn(Schema):
    key: UUID
    table_id: int
    waiter_id: int | None = None


@router.post("/waiting/{int:waiting_id}/seat", auth=needs("take_orders"))
def seat_waiting(request, waiting_id: int, data: SeatIn):
    order = rules.seat_waiting(request, waiting_id, key=data.key, table_id=data.table_id, waiter_id=data.waiter_id)
    return {"order_id": order.id}
