"""The floor: tables and their states, floor plans, and the waiting list."""

from collections import Counter as Tally
from collections import defaultdict
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import Exists, OuterRef, Subquery
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field

from people.access import Problem, needs
from people.audit import changes, record
from people.fields import Limited, Name, Phone
from people.models import Staff
from people.permissions import Role

from . import kitchen
from . import orders as rules
from .bookings import GAP, HOLDS, is_held, next_bookings, refuse_if_booked
from .models import Booking, Floor, Layout, Order, OrderLine, Table, Waiting

router = Router()
S = OrderLine.Status
MOST_TRIES = 60  # wrong codes, until the code of a table is locked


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


def add_totals(orders):
    """Works out what all these orders cost in one go. Money knows how; it stands on top of this app, so it is asked only here."""
    from money.bills import comes_to

    sums = comes_to(orders)
    for order in orders:
        order.comes_to = sums[order.id]
    return orders


def total(order):
    """What the guests pay for it, GST and offers included."""
    return order.comes_to if hasattr(order, "comes_to") else add_totals([order])[0].comes_to


# ---------------------------------------------------------------- tables


def paying(order):
    """Whether money is on its way from a phone: "odd" needs a person, "now" is somebody at the payment page, "first" a held order."""
    pages = {page.status for page in order.online_payments.all() if page.status != "open" or page.made_at > timezone.now() - timedelta(minutes=30)}
    held = any(line.ticket.waits_for == kitchen.Wait.PAYMENT and line.status == S.WAITING for line in order.lines.all())
    return "odd" if "odd" in pages else "now" if "open" in pages else "first" if held else ""


def brief(order):
    lines = order.lines.all()
    moments = [order.opened_at, order.bill_asked_at, order.waiter_called_at, *(line.ticket.sent_at for line in lines), *(line.served_at for line in lines)]
    return {
        "id": order.id, "number": order.number, "guests": order.guests, "opened_at": order.opened_at, "progress": progress(order), "total": total(order),
        "bill_asked": bool(order.bill_asked_at), "is_billed": order.is_billed, "is_paid": order.is_paid, "called_at": order.waiter_called_at,
        "paying": paying(order), "phones": len(order.seats.all()),
        "opened_by": order.opened_by.full_name if order.opened_by else "", "last_at": max(moment for moment in moments if moment),
    }  # fmt: skip


def table_state(table, orders, booking):
    """(state, since when). An order wins, except over "Out of service"."""
    if table.hold == "blocked" or (table.hold and not orders):
        return table.hold, table.held_at
    if orders:
        return "busy", orders[0].opened_at
    if booking and is_held(booking):
        return "booked", max(booking.starts_at - GAP, booking.made_at)
    return "free", max(filter(None, (getattr(table, "freed_at", None), table.held_at)), default=None)


def guests_of(orders):
    """Until when the guests at a table may order from their phones."""
    visit = next((order.visit for order in orders if hasattr(order, "visit") and order.visit.open_until > timezone.now()), None)
    return visit and {"open_until": visit.open_until, "locked": visit.wrong_tries >= MOST_TRIES}


@router.get("/tables", auth=needs("take_orders", "watch_service", "manage_tables"))
def list_tables(request, hidden: bool = False):
    """Every table with its state. `hidden` adds the ones that the floor plan in use leaves out, for whoever changes the plan."""
    user, now, booked = request.user, timezone.now(), next_bookings()
    at_table = defaultdict(list)  # after a split, a table has several orders
    found = Order.objects.filter(status="open", table__isnull=False).order_by("id").select_related("opened_by", "visit")
    for order in add_totals(list(found.prefetch_related("lines__ticket", "online_payments", "seats"))):
        at_table[order.table_id].append(order)
    mine = set(rules.visible_orders(user).filter(status="open", table__isnull=False).values_list("id", flat=True))
    last = Order.objects.filter(table=OuterRef("pk"), status__in=["closed", "cancelled"]).order_by("-closed_at").values("closed_at")[:1]
    paid = Order.objects.filter(table=OuterRef("pk"), status="closed", closed_at__gt=now - timedelta(minutes=15))
    # A guest held their phone to the tag of the table, and has not ordered yet.
    tapped = set(Table.objects.filter(tags__is_on=True, tags__taps__at__gt=now - timedelta(minutes=30)).values_list("id", flat=True))
    shown = Table.objects.filter(is_active=True, **({} if hidden else {"is_hidden": False}))
    tables = []
    for table in shown.select_related("waiter").annotate(freed_at=Subquery(last), just_paid=Exists(paid)):
        orders, booking = at_table[table.id], booked.get(table.id)
        state, since = table_state(table, orders, booking)
        own = [brief(order) for order in orders if order.id in mine]
        tables.append(
            {
                "id": table.id, "name": table.name, "label": table.label, "section": table.section, "seats": table.seats, "notes": table.notes,
                "place": {"x": table.x, "y": table.y, "width": table.width, "height": table.height, "shape": table.shape}, "is_hidden": table.is_hidden,
                "state": state, "since": since, "hold_note": table.hold_note, "waiter": person(table.waiter), "is_mine": table.waiter_id == user.id,
                # Someone else's order shows only as "busy".
                "order": own[0] if own else None, "more_orders": own[1:], "guests": guests_of(orders),
                "just_paid": table.just_paid and not orders, "tapped": table.id in tapped and not orders,
                "booking": booking and {"id": booking.id, "starts_at": booking.starts_at, "guests": booking.guests, "status": booking.status},
            }
        )  # fmt: skip
    plans = defaultdict(list)
    for plan in Layout.objects.order_by("id"):
        plans[plan.section].append({"id": plan.id, "name": plan.name, "is_current": plan.is_current})
    names = list(dict.fromkeys([*Floor.objects.values_list("name", flat=True), *(table["section"] for table in tables)]))
    floors = [{"name": name, "layouts": plans[name]} for name in names]
    return {"now": now, "tables": tables, "floors": floors, "waiting": Waiting.objects.filter(status="waiting").count()}


# ---------------------------------------------------------------- floors and tables

SIZES = {"long": (120, 70), "booth": (140, 70), "counter": (60, 40)}  # the others are 80 by 80
GUTTER = 20  # between two tables that find their place by themselves
Shape = Literal["square", "round", "long", "booth", "counter", "other"]
Seats = Annotated[int, Field(ge=1, le=100)]


class FloorIn(Schema):
    name: Limited(40, 1)


@router.post("/floors", auth=needs("manage_tables"))
@transaction.atomic
def add_floor(request, data: FloorIn):
    refuse_same_floor(data.name)
    record(request, "floor_added", subject=Floor.objects.create(name=data.name))
    return list_tables(request)


def refuse_same_floor(name, but=""):
    used = (
        Floor.objects.filter(name__iexact=name).exclude(name=but).exists()
        or Table.objects.filter(is_active=True, section__iexact=name).exclude(section=but).exists()
    )
    if used:
        raise Problem(409, "name_taken", "There is already a floor with this name.", {"name": "Already used."})


class FloorChangeIn(Schema):
    name: Limited(40) = ""
    to: Limited(40, 1)


@router.put("/floors", auth=needs("manage_tables"))
@transaction.atomic
def rename_floor(request, data: FloorChangeIn):
    refuse_same_floor(data.to, but=data.name)
    if not Floor.objects.filter(name=data.name).update(name=data.to):
        Floor.objects.create(name=data.to)
    Table.objects.filter(section=data.name).update(section=data.to)
    Layout.objects.filter(section=data.name).update(section=data.to)
    record(request, "floor_changed", subject=data.to, name=[data.name, data.to])
    return list_tables(request)


def standing_in(section):
    """The room each visible table of a floor takes up, with the space around it."""
    rows = Table.objects.filter(is_active=True, is_hidden=False, section=section)
    return [(t.x - GUTTER, t.y - GUTTER, t.x + t.width + GUTTER, t.y + t.height + GUTTER) for t in rows]


def place_tables(tables, section, per_row=8):
    """Gives new tables the first free spots, row after row, so that none lands on another one."""
    taken, spot = standing_in(section), 0
    for table in tables:
        width, height = table.width, table.height
        while True:
            row, column = divmod(spot, per_row)
            x, y = GUTTER + column * (width + GUTTER), GUTTER + row * (height + GUTTER)
            spot += 1
            if not any(x < right and x + width > left and y < bottom and y + height > top for left, top, right, bottom in taken):
                break
        table.x, table.y = x, y


class TableIn(Schema):
    name: Limited(20, 1)
    label: Limited(40) = ""
    section: Limited(40) = ""
    seats: Seats
    shape: Shape = "square"
    notes: Limited(200) = ""


def save_table(request, table, data, action):
    before = {field: getattr(table, field) for field in data} if table.pk else {}
    for field, value in data.items():
        setattr(table, field, value)
    if not table.pk or before["section"] != table.section:
        place_tables([table], table.section)
        remember_floor(table.section)
    try:
        with transaction.atomic():
            table.save()
    except IntegrityError:
        raise Problem(409, "name_taken", "There is already a table with this name.", {"name": "Already used."}) from None
    record(request, action, subject=table, **(changes(before, data) if before else data))
    return list_tables(request)


def remember_floor(section):
    if section and not Floor.objects.filter(name=section).exists():
        refuse_same_floor(section, but=section)
        Floor.objects.create(name=section)


def table_to_change(table_id):
    return get_object_or_404(Table.objects.select_for_update(of=("self",)), pk=table_id, is_active=True)


@router.post("/tables", auth=needs("manage_tables"))
@transaction.atomic
def add_table(request, data: TableIn):
    return save_table(request, Table(), data.dict(), "table_added")


@router.put("/tables/{int:table_id}", auth=needs("manage_tables"))
@transaction.atomic
def change_table(request, table_id: int, data: TableIn):
    table = table_to_change(table_id)
    return save_table(request, table, {**{f: getattr(table, f) for f in data.dict()}, **data.dict(exclude_unset=True)}, "table_changed")


class PlaceIn(Schema):
    x: Annotated[int, Field(ge=0, le=20_000)]
    y: Annotated[int, Field(ge=0, le=20_000)]


@router.put("/tables/{int:table_id}/place", auth=needs("manage_tables"))
@transaction.atomic
def move_table(request, table_id: int, data: PlaceIn):
    """Somebody dragged a table on the floor plan. Not worth a line in the audit log."""
    table = table_to_change(table_id)
    table.x, table.y = data.x, data.y
    table.save(update_fields=["x", "y"])
    return list_tables(request, hidden=True)


def in_use(tables):
    """Those with guests, or with a booking still to come."""
    ids = [table.id for table in tables]
    busy = set(Order.objects.filter(table__in=ids, status="open").values_list("table_id", flat=True))
    busy |= set(Booking.objects.filter(table__in=ids, status__in=HOLDS, starts_at__gt=timezone.now()).values_list("table_id", flat=True))
    return [table for table in tables if table.id in busy]


def take_away(tables):
    """All of them or none: one with guests or a booking stops it."""
    used = in_use(tables)
    if used:
        names = ", ".join(table.name for table in used)
        raise Problem(409, "table_in_use", f"Table {names} has an open order or an upcoming booking. Finish or move that first.")
    Table.objects.filter(id__in=[table.id for table in tables]).update(is_active=False)


@router.post("/tables/{int:table_id}/remove", auth=needs("manage_tables"))
@transaction.atomic
def remove_table(request, table_id: int):
    table = table_to_change(table_id)
    take_away([table])
    record(request, "table_removed", subject=table)
    return list_tables(request)


class ManyIn(Schema):
    prefix: Limited(14) = ""
    first: Annotated[int, Field(ge=0, le=9999)] = 1
    count: Annotated[int, Field(ge=1, le=100)]
    digits: Annotated[int, Field(ge=0, le=6)] = 0  # 2 writes 01
    section: Limited(40) = ""
    seats: Seats
    shape: Shape = "square"
    per_row: Annotated[int, Field(ge=1, le=50)] = 5


@router.post("/tables/many", auth=needs("manage_tables"))
@transaction.atomic
def add_many_tables(request, data: ManyIn):
    names = [f"{data.prefix}{number:0{data.digits}d}" for number in range(data.first, data.first + data.count)]
    taken = {name.lower() for name in Table.objects.filter(is_active=True).values_list("name", flat=True)} & {name.lower() for name in names}
    if taken:
        raise Problem(409, "name_taken", f"These names are already used: {', '.join(sorted(taken))}.", {"first": "Choose another number."})
    width, height = SIZES.get(data.shape, (80, 80))
    tables = [Table(name=name, section=data.section, seats=data.seats, shape=data.shape, width=width, height=height) for name in names]
    place_tables(tables, data.section, data.per_row)
    remember_floor(data.section)
    Table.objects.bulk_create(tables)
    record(request, "table_added", subject=f"{len(names)} tables", names=f"{names[0]} to {names[-1]}", section=data.section, seats=data.seats)
    return list_tables(request)


class ChangeManyIn(Schema):
    ids: list[int] = Field(min_length=1, max_length=500)
    seats: Seats | None = None
    shape: Shape | None = None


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
    tables = many_tables(data.ids)
    take_away(tables)
    record(request, "table_removed", subject=f"{len(tables)} tables", names=", ".join(t.name for t in tables))
    return list_tables(request)


class StateIn(Schema):
    state: Literal["free", "busy", "reserved", "cleaning", "blocked"]


@router.post("/tables/{int:table_id}/state", auth=needs("take_orders", "manage_tables"))
@transaction.atomic
def set_table_state(request, table_id: int, data: StateIn):
    """Marks a table by hand. "busy" opens an order without dishes, and every other state ends such an order again."""
    table = table_to_change(table_id)
    if data.state == "busy":
        rules.occupy(request, table)
        return list_tables(request)
    rules.end_empty_orders(request, table)
    hold = "" if data.state == "free" else data.state
    if data.state == "free":
        refuse_if_booked(table)
    if table.hold != hold:
        before = table.get_hold_display()
        table.hold, table.hold_note, table.held_at = hold, "", timezone.now()
        table.save(update_fields=["hold", "hold_note", "held_at"])
        if hold:
            record(request, "table_held", subject=table, state=table.get_hold_display())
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


class LayoutIn(Schema):
    section: Limited(40) = ""
    name: Limited(60, 1)


def as_it_stands(section):
    rows = Table.objects.filter(is_active=True, is_hidden=False, section=section)
    return {str(t.id): {"x": t.x, "y": t.y, "width": t.width, "height": t.height} for t in rows}


@router.post("/layouts", auth=needs("manage_tables"))
@transaction.atomic
def add_layout(request, data: LayoutIn):
    """Saves how the floor looks now under a name. The first one of a floor is in use at once."""
    first = not Layout.objects.filter(section=data.section).exists()
    try:
        with transaction.atomic():
            plan = Layout.objects.create(section=data.section, name=data.name, is_current=first, places=as_it_stands(data.section))
    except IntegrityError:
        raise Problem(409, "name_taken", "This floor already has a layout with this name.", {"name": "Already used."}) from None
    record(request, "layout_added", subject=plan)
    return list_tables(request)


def layout_to_change(layout_id):
    # All plans of the floor are locked, so two people cannot put two of them in use.
    section = get_object_or_404(Layout, pk=layout_id).section
    return next(plan for plan in Layout.objects.select_for_update().filter(section=section) if plan.id == layout_id)


@router.post("/layouts/{int:layout_id}/save", auth=needs("manage_tables"))
@transaction.atomic
def save_layout(request, layout_id: int):
    """Keeps how the floor looks now, under the name it already has."""
    plan = layout_to_change(layout_id)
    plan.places = as_it_stands(plan.section)
    plan.save(update_fields=["places"])
    record(request, "layout_changed", subject=plan)
    return list_tables(request)


@router.post("/layouts/{int:layout_id}/use", auth=needs("manage_tables"))
@transaction.atomic
def use_layout(request, layout_id: int):
    """Tables go to their saved places, and those that the layout does not know disappear from the floor."""
    plan = layout_to_change(layout_id)
    tables = list(Table.objects.select_for_update(of=("self",)).filter(is_active=True, section=plan.section).order_by("id"))
    used = in_use([table for table in tables if str(table.id) not in plan.places])
    if used:
        names = ", ".join(table.name for table in used)
        raise Problem(409, "table_in_use", f"Table {names} still has an open order or booking and is not in this layout. Close or move it first.")
    for table in tables:
        place = plan.places.get(str(table.id), {})
        table.is_hidden = not place
        for field, value in place.items():
            setattr(table, field, value)
        table.save(update_fields=["is_hidden", "x", "y", "width", "height"])
    if not plan.is_current:
        Layout.objects.filter(section=plan.section, is_current=True).update(is_current=False)
        plan.is_current = True
        plan.save(update_fields=["is_current"])
    record(request, "layout_used", subject=plan)
    return list_tables(request)


@router.post("/layouts/{int:layout_id}/remove", auth=needs("manage_tables"))
@transaction.atomic
def remove_layout(request, layout_id: int):
    plan = layout_to_change(layout_id)
    if plan.is_current:
        raise Problem(409, "in_use", "This layout is in use. Switch to another layout first.")
    record(request, "layout_removed", subject=plan)
    plan.delete()
    return list_tables(request)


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
