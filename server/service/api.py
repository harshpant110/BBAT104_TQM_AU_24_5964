"""Orders, tickets and the kitchen. The menu and the floor have files of their own."""

from collections import defaultdict
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID

from django.db import transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field, StringConstraints

from people.access import Problem, needs
from people.fields import Day, Limited, Moment, Paise, Phone, Reason, Text
from people.permissions import Role
from restaurant.models import Restaurant
from restaurant.words import whatsapp

from . import kitchen, moving
from . import orders as rules
from .bookings import booked_today
from .floor import add_totals, person, progress, total
from .menu import dish_photo_url
from .models import Order, OrderLine, Station, Table, Ticket, TicketTalk

router = Router()
S = OrderLine.Status


def line_dict(line):
    return {
        "id": line.id, "ticket_id": line.ticket_id, "dish_id": line.dish_id, "name": line.name, "food_type": line.food_type,
        "photo": dish_photo_url(line.dish, thumb=True),
        "options": line.options, "unit_price": line.unit_price, "quantity": line.quantity, "amount": line.amount,
        "note": line.note, "status": line.status, "cancel_reason": line.cancel_reason, "refused": line.refused,
        "seat": line.seat, "allergy": line.allergy, "grams": line.grams, "part_of": line.part_of_id,
    }  # fmt: skip


def order_row(order, user):
    return {
        "id": order.id,
        "number": order.number,
        "kind": order.kind,
        "way": order.way,
        "source": order.source,
        "is_online": order.is_online,
        "came_from": order.came_from,
        "status": order.status,
        "place": order.place,
        "table_id": order.table_id,
        "waiter": person(order.waiter) or {"id": 0, "name": order.answerer},
        "is_mine": order.waiter_id == user.id,
        "opened_at": order.opened_at,
        "closed_at": order.closed_at,
        "guests": order.guests,
        # The Owner never sees who the guests are.
        "guest_name": "" if user.role == Role.OWNER else order.guest_name,
        "progress": progress(order),
        "total": total(order),
        "bill_asked": bool(order.bill_asked_at),
        "bill_asked_at": order.bill_asked_at,
        # A cashier has it in hand.
        "bill_taken": order.is_billed or bool(order.bill_asked_at and order.bills.exclude(status="cancelled").exists()),
        "ready_at": min((line.ready_at for line in order.lines.all() if line.status == S.READY and line.ready_at), default=None),
        "called_at": order.waiter_called_at,
        "is_billed": order.is_billed,
        "is_paid": order.is_paid,
        "split_from": order.split_from_id,
    }


def order_dict(order, user):
    order = Order.objects.select_related("table", "waiter", "customer").prefetch_related("lines__ticket", "lines__dish").get(pk=order.pk)
    lines, talks = list(order.lines.all()), defaultdict(list)
    # Dishes that were moved here from another bill bring their ticket along.
    tickets = Ticket.objects.filter(Q(order=order) | Q(id__in={line.ticket_id for line in lines})).select_related("course", "station")
    for row in TicketTalk.objects.filter(ticket__in=tickets).select_related("by", "answered_by"):
        talks[row.ticket_id].append(talk_dict(row))
    related = Order.objects.filter(Q(split_from=order.split_from_id or order.id) | Q(pk=order.split_from_id)).exclude(pk=order.pk).order_by("id")
    return {
        **order_row(order, user),
        **contact(order, user),
        "customer": order.customer and {"id": order.customer_id, "name": order.customer.name} if order.customer_id and user.can("see_customers") else None,
        "note": order.note,
        "allergies": order.allergies,
        "cancel_reason": order.cancel_reason,
        "joined_into": order.joined_into_id,
        "can_change": order.status == "open" and rules.may_change(user, order),
        "guests_can_join": order.status == "open" and bool(order.table_id) and order.split_from_id is None and Restaurant.current().table_ordering,
        "related": [{"id": o.id, "status": o.status, "is_paid": o.is_paid} for o in related],
        "tickets": [
            {
                "id": t.id,
                "number": t.number,
                "sent_at": t.sent_at,
                "waits_for": t.waits_for,
                "due_at": t.due_at,
                "course": t.course.name if t.course else "",
                "station": t.station.name if t.station else "",
                "by_guest": t.sent_by_id is None,
                "is_priority": t.is_priority,
                "on_hold": t.on_hold,
                "talks": talks[t.id],
                "lines": [line_dict(line) for line in lines if line.ticket_id == t.id],
            }
            for t in tickets
            if any(line.ticket_id == t.id for line in lines)
        ],
    }


def contact(order, user):
    """How to reach the guest, with a message that only has to be sent."""
    from guests.mail import about_order

    phone = "" if user.role == Role.OWNER else order.guest_phone
    return {"guest_phone": phone, "whatsapp": phone and whatsapp(phone, about_order(order))}


def talk_dict(row):
    return {
        "id": row.id, "kind": row.kind, "text": row.text, "by": row.by.full_name, "at": row.at,
        "answer": row.answer, "answered_by": row.answered_by.full_name if row.answered_by else "", "answered_at": row.answered_at,
    }  # fmt: skip


SEES_ORDERS = needs("take_orders", "watch_service", "manage_orders", "handle_guest_orders")
PAGE = 50


@router.get("/orders", auth=SEES_ORDERS)
def list_orders(
    request, status: Literal["", "open", "closed", "cancelled"] = "", of: Literal["", *rules.OF] = "", waiter: int | None = None, table: int | None = None,
    since: Day | None = None, until: Day | None = None, text: Limited(60) = "", page: int = 1,
):  # fmt: skip
    found = rules.search_orders(request.user, status=status, of=of, waiter=waiter, table=table, since=since, until=until, text=text)
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(found[start : start + PAGE + 1])
    return {"orders": [order_row(o, request.user) for o in add_totals(rows[:PAGE])], "more": len(rows) > PAGE}


class OrderIn(Schema):
    key: UUID
    kind: Order.Kind
    table_id: int | None = None
    waiter_id: int | None = None
    guests: Annotated[int, Field(ge=1, le=200)] | None = None
    guest_name: Limited(120) = ""
    guest_phone: Phone = ""
    way: Literal["", "phone", "car"] = ""


@router.post("/orders", auth=needs("take_orders"))
def open_order(request, data: OrderIn):
    return order_dict(rules.open_order(request, **data.dict()), request.user)


class BesideIn(Schema):
    key: UUID


@router.post("/orders/{int:order_id}/beside", auth=needs("take_orders"))
def open_beside(request, order_id: int, data: BesideIn):
    """One more order at the same table. Returns the new one."""
    return order_dict(rules.open_beside(request, order_id, key=data.key), request.user)


@router.get("/orders/find", auth=SEES_ORDERS)
def find_order(request, code: Limited(30, 1)):
    """A scanned kitchen ticket ("KOT 12"), or a typed order number."""
    number = code.upper().removeprefix("KOT").lstrip("# ")
    seen, today = rules.visible_orders(request.user), Restaurant.current().day_of()
    if code.upper().startswith("KOT") and number.isdecimal() and len(number) < 10:
        order = seen.filter(lines__ticket__number=int(number), lines__ticket__day=today).first()
    else:
        order = seen.filter(number=number).first()
        if not order and number.isdecimal() and len(number) < 5:
            order = seen.filter(number=f"{today:%Y%m%d}-{int(number):04d}").first()
    if not order:
        raise Problem(404, "not_found", "No order has this number.")
    return {"order_id": order.id}


@router.get("/orders/{int:order_id}", auth=SEES_ORDERS)
def read_order(request, order_id: int):
    return order_dict(get_object_or_404(rules.visible_orders(request.user), pk=order_id), request.user)


class ItemIn(Schema):
    dish_id: int
    quantity: Annotated[int, Field(ge=1, le=99)]
    options: list[int] = Field(default=[], max_length=50)
    note: Limited(200) = ""
    picks: list[int] = Field(default=[], max_length=20)  # the dishes chosen for a set meal; one twice is listed twice
    portion: Literal["", "half", "own"] = ""
    # The rest is for staff only.
    portion_name: Limited(40) = ""
    portion_price: Paise | None = None
    gross_grams: Annotated[int, Field(ge=1, le=100_000)] | None = None
    tare_grams: Annotated[int, Field(ge=0, le=50_000)] | None = None
    course_id: int | None = None
    seat: Annotated[int, Field(ge=1, le=99)] | None = None
    allergy: Limited(500) = ""  # of the guest at that seat; without a seat, only for this dish


# {"": for everybody, "3": for seat 3}
Allergies = Annotated[dict[Annotated[str, StringConstraints(pattern=r"^([1-9][0-9]?)?$")], Limited(500)], Field(max_length=100)]


class TicketIn(Schema):
    key: UUID
    items: list[ItemIn] = Field(min_length=1, max_length=100)
    is_priority: bool = False
    hold: bool = False  # nothing goes to the kitchen until someone lets it go
    due_at: Moment | None = None  # or until this time
    allergies: Allergies | None = None  # not sent: they stay as they are

    def sending(self):
        return self.dict(include={"key", "is_priority", "hold", "due_at", "allergies"})


CHANGES_ORDERS = needs("take_orders", "manage_orders", "handle_guest_orders")


@router.post("/orders/{int:order_id}/send", auth=CHANGES_ORDERS)
def send_to_kitchen(request, order_id: int, data: TicketIn):
    return order_dict(rules.send_to_kitchen(request, order_id, items=data.items, **data.sending()), request.user)


@router.post("/tickets/{int:ticket_id}/release", auth=CHANGES_ORDERS)
def release_ticket(request, ticket_id: int):
    """The next course, or something held back, goes to the kitchen now."""
    return order_dict(kitchen.release(request, ticket_id), request.user)


class PlanIn(Schema):
    due_at: Moment | None


@router.post("/tickets/{int:ticket_id}/plan", auth=CHANGES_ORDERS)
def plan_ticket(request, ticket_id: int, data: PlanIn):
    return order_dict(kitchen.plan(request, ticket_id, data.due_at), request.user)


class AllergiesIn(Schema):
    allergies: Allergies


@router.put("/orders/{int:order_id}/allergies", auth=CHANGES_ORDERS)
def change_allergies(request, order_id: int, data: AllergiesIn):
    return order_dict(rules.change_allergies(request, order_id, data.allergies), request.user)


class ServeIn(Schema):
    line_ids: list[int] | None = Field(default=None, max_length=200)


class OrderDetailsIn(Schema):
    guest_name: Limited(80) = ""
    note: Limited(300) = ""


@router.put("/orders/{int:order_id}/details", auth=CHANGES_ORDERS)
def change_details(request, order_id: int, data: OrderDetailsIn):
    return order_dict(rules.change_details(request, order_id, data.dict()), request.user)


@router.post("/orders/{int:order_id}/serve", auth=CHANGES_ORDERS)
def serve(request, order_id: int, data: ServeIn):
    return order_dict(rules.serve(request, order_id, data.line_ids), request.user)


@router.post("/orders/{int:order_id}/ask-bill", auth=CHANGES_ORDERS)
def ask_for_bill(request, order_id: int):
    return order_dict(rules.ask_for_bill(request, order_id), request.user)


@router.post("/orders/{int:order_id}/called", auth=CHANGES_ORDERS)
def answer_call(request, order_id: int, what: Literal["waiter", "bill"] = "waiter"):
    return order_dict(rules.answer_call(request, order_id, what), request.user)


class CancelOrderIn(Schema):
    reason: Text = ""


@router.post("/orders/{int:order_id}/cancel", auth=CHANGES_ORDERS)
def cancel_order(request, order_id: int, data: CancelOrderIn):
    return order_dict(rules.cancel_order(request, order_id, data.reason), request.user)


class CancelledLineIn(Schema):
    line_id: int
    quantity: Annotated[int, Field(ge=1, le=99)]


class CancelLinesIn(Schema):
    items: list[CancelledLineIn] = Field(min_length=1, max_length=100)
    reason: Reason

    def wanted(self):
        return {item.line_id: item.quantity for item in self.items}


@router.post("/orders/{int:order_id}/cancel-dishes", auth=needs("manage_orders"))
@transaction.atomic
def cancel_dishes(request, order_id: int, data: CancelLinesIn):
    order = rules.order_to_change(request.user, order_id)
    rules.cancel_lines(request, order, data.wanted(), data.reason)
    return order_dict(order, request.user)


# ---------------------------------------------------------------- several bills

SPLITS = needs("take_orders", "manage_orders", "handle_guest_orders", "take_payments")


class SomeDishesIn(Schema):
    items: list[CancelledLineIn] = Field(min_length=1, max_length=100)

    def wanted(self):
        return {item.line_id: item.quantity for item in self.items}


class SplitIn(SomeDishesIn):
    key: UUID


@router.post("/orders/{int:order_id}/split", auth=SPLITS)
def split_order(request, order_id: int, data: SplitIn):
    """Some of the dishes go on a second bill. Returns that new order."""
    return order_dict(moving.split(request, order_id, key=data.key, wanted=data.wanted()), request.user)


class MoveDishesIn(SomeDishesIn):
    to: int


@router.post("/orders/{int:order_id}/move-dishes", auth=SPLITS)
def move_dishes(request, order_id: int, data: MoveDishesIn):
    return order_dict(moving.move_dishes(request, order_id, data.to, data.wanted()), request.user)


class JoinIn(Schema):
    to: int


@router.post("/orders/{int:order_id}/join", auth=SPLITS)
def join_orders(request, order_id: int, data: JoinIn):
    return order_dict(moving.join(request, order_id, data.to), request.user)


class WaiterIn(Schema):
    waiter_id: int
    reason: Reason


@router.post("/orders/{int:order_id}/waiter", auth=needs("manage_orders"))
def give_to_waiter(request, order_id: int, data: WaiterIn):
    return order_dict(rules.give_to_waiter(request, order_id, data.waiter_id, data.reason), request.user)


class MoveIn(Schema):
    table_id: int


@router.post("/orders/{int:order_id}/table", auth=needs("take_orders", "manage_orders", "handle_guest_orders"))
def move_to_table(request, order_id: int, data: MoveIn):
    return order_dict(rules.move_to_table(request, order_id, data.table_id), request.user)


def kitchen_now():
    late = timezone.now() - timedelta(minutes=Restaurant.current().kitchen_target_minutes)
    waiting = OrderLine.objects.filter(status__in=kitchen.IN_KITCHEN, is_meal=False)
    return {
        "new": tickets_with(S.NEW),
        "accepted": tickets_with(S.ACCEPTED),
        "cooking": tickets_with(S.COOKING),
        "ready": tickets_with(S.READY),
        "late": waiting.filter(ticket__sent_at__lt=late, ticket__on_hold=False).values("ticket").distinct().count(),
        "plates": sum(waiting.values_list("quantity", flat=True)),
    }


@router.get("/kitchen/now", auth=needs("take_orders", "watch_service", "work_kitchen"))
def read_kitchen_now(request):
    """How busy the kitchen is, for whoever takes an order. Only numbers."""
    return kitchen_now()


@router.get("/today", auth=needs("watch_service"))
def read_today(request):
    """The Manager's and Owner's overview of the running service."""
    restaurant = Restaurant.current()
    orders = Order.objects.filter(day=restaurant.day_of()).exclude(ended="joined")
    tables = Table.objects.filter(is_active=True).aggregate(
        blocked=Count("id", filter=~Q(hold=""), distinct=True),
        busy=Count("id", filter=Q(orders__status="open"), distinct=True),
        all=Count("id", distinct=True),
    )
    return {
        "orders": {
            "open": Order.objects.filter(status="open").count(),
            "online": orders.filter(Order.ONLINE).count(),
            "all": orders.count(),
            "takeaway": Order.objects.filter(status="open", kind="takeaway").count(),
            "closed": orders.filter(status="closed").count(),
            "cancelled": orders.filter(status="cancelled").count(),
        },
        "tables": {**tables, "free": tables["all"] - tables["busy"] - tables["blocked"]},
        "booked": booked_today(),
        "kitchen": kitchen_now(),
    }


def tickets_with(*statuses):
    return OrderLine.objects.filter(status__in=statuses).values("ticket").distinct().count()


# ---------------------------------------------------------------- kitchen


PRINTS_TICKETS = needs("work_kitchen", "manage_orders", "take_orders", "take_payments")


def tickets_of(user):
    """The tickets somebody may print. A waiter only those of their own tables."""
    if user.can("work_kitchen") or user.can("take_payments"):
        return Ticket.objects.all()
    return Ticket.objects.filter(order__in=rules.visible_orders(user))


def place_of(order):
    return order.place if order.table_id else f"{order.place} {order.number}"


def ticket_dict(ticket):
    """What the kitchen sees: dishes, quantities, notes, and who they are for. No prices."""
    lines = [line for line in ticket.lines.all() if not line.is_meal]
    return {
        "id": ticket.id,
        "order_id": ticket.order_id,
        "order": ticket.order.number,
        "table_id": ticket.order.table_id,
        "number": ticket.number,
        # Usually one place. Dishes that were moved to another table's bill go to that table.
        "place": " and ".join(dict.fromkeys(place_of(line.order) for line in lines)) or place_of(ticket.order),
        "where": " and ".join(dict.fromkeys(line.order.place for line in lines)) or ticket.order.place,
        "guest": ticket.order.guest_name,
        "is_online": ticket.order.is_online,
        "course": ticket.course.name if ticket.course else "",
        "waits": bool(ticket.waits_for),
        "is_printed": any(job.status == "done" for job in ticket.jobs.all()),
        "note": ticket.order.note,
        "allergy": ticket.order.allergies.get("", ""),
        "sent_at": ticket.sent_at,
        "is_priority": ticket.is_priority,
        "on_hold": ticket.on_hold,
        "station_id": ticket.station_id,
        "station": ticket.station.name if ticket.station else "",
        "lines": [
            {
                "id": line.id, "name": line.name, "food_type": line.food_type, "quantity": line.quantity, "status": line.status,
                "options": [option["name"] for option in line.options], "note": line.note, "seat": line.seat, "allergy": line.allergy,
                "meal": line.part_of.name if line.part_of else "",
            }
            for line in lines
        ],
    }  # fmt: skip


TICKETS = Ticket.objects.select_related("order__table", "station", "course").prefetch_related("lines__part_of", "lines__order__table", "jobs")


@router.get("/kitchen", auth=needs("work_kitchen"))
def read_kitchen(request):
    from devices.buzzers import on_tables

    active = OrderLine.objects.filter(Q(status__in=kitchen.STEPS) | Q(status="waiting", ticket__waits_for__in=kitchen.KEPT, order__status="open")).values(
        "ticket"
    )
    return {
        "now": timezone.now(),
        "target_minutes": Restaurant.current().kitchen_target_minutes,
        "stations": [{"id": s.id, "name": s.name, "target_minutes": s.target_minutes} for s in Station.objects.filter(is_active=True)],
        "starts_at_once": Restaurant.current().fast_kitchen,
        "tickets": [ticket_dict(ticket) for ticket in TICKETS.filter(id__in=active)],
        "performance": kitchen.performance(Restaurant.current().day_of()),
        "buzzers": on_tables(),
        "to_answer": [
            {
                "id": t.id, "order": t.order.number, "where": t.order.place, "guest": t.order.guest_name, "opened_at": t.order.opened_at, "note": t.order.note,
                "dishes": [{"name": line.name, "quantity": line.quantity, "options": [o["name"] for o in line.options], "note": line.note}
                           for line in t.lines.all() if not line.part_of_id],
            }
            for t in Ticket.objects.filter(waits_for="staff", order__status="open").select_related("order__table").prefetch_related("lines").order_by("id")
        ],
    }  # fmt: skip


class KitchenSaysIn(Schema):
    accept: bool
    reason: Limited(300) = ""


@router.post("/kitchen/tickets/{int:ticket_id}/answer", auth=needs("work_kitchen"))
def answer_guests(request, ticket_id: int, data: KitchenSaysIn):
    """The kitchen takes what a guest ordered, or not. Starting without the payment is not its decision."""
    from guests.orders import answer_ticket

    answer_ticket(request, ticket_id, data.accept, data.reason, kitchen=True)
    return {"accepted": data.accept}


@router.get("/kitchen/tickets/{int:ticket_id}/guest", auth=needs("work_kitchen", "manage_orders"))
def read_guest(request, ticket_id: int):
    """Who to call about a ticket. Only while the order is open."""
    order = get_object_or_404(Ticket.objects.select_related("order").filter(waits_for__in=["", *kitchen.KEPT]), pk=ticket_id, order__status="open").order
    return {"name": "" if request.user.role == Role.OWNER else order.guest_name, **contact(order, request.user)}


class MarkIn(Schema):
    is_priority: bool | None = None
    on_hold: bool | None = None


@router.post("/kitchen/tickets/{int:ticket_id}/mark", auth=needs("work_kitchen"))
def mark_ticket(request, ticket_id: int, data: MarkIn):
    kitchen.mark(ticket_id, **data.dict(exclude_none=True))
    return ticket_dict(TICKETS.get(pk=ticket_id))


@router.post("/kitchen/tickets/{int:ticket_id}/served", auth=needs("work_kitchen"))
def hand_out(request, ticket_id: int):
    kitchen.hand_out(ticket_id)
    return ticket_dict(TICKETS.get(pk=ticket_id))


@router.get("/kitchen/tickets/{int:ticket_id}", auth=needs("work_kitchen", "manage_orders"))
def read_ticket(request, ticket_id: int):
    return ticket_dict(get_object_or_404(TICKETS, pk=ticket_id))


class StepIn(Schema):
    to: Literal["new", "accepted", "cooking", "ready"]
    was: dict[int, str] | None = None  # how a device without a connection knew the dishes: a change that no longer fits is refused


def lines_to_move(**where):
    """Locks the orders first, like every other change to an order."""
    if not kitchen.lock_orders_of(OrderLine.objects.filter(**where)):
        raise Problem(404, "not_found", "That was not found.")
    return OrderLine.objects.filter(**where)


def still_fits(line, was, to):
    """A dish that somebody else moved to the same step, or served, does not matter. One that was cancelled or is new does."""
    return line.status in (was[line.id], to, "served") if line.id in was else line.status not in kitchen.STEPS


@router.post("/kitchen/tickets/{int:ticket_id}/move", auth=needs("work_kitchen"))
@transaction.atomic
def move_ticket(request, ticket_id: int, data: StepIn):
    if data.to in ("accepted", "cooking"):
        kitchen.fire(ticket_id, data.to)
    lines = lines_to_move(ticket_id=ticket_id, is_meal=False)
    if data.was is not None and not all(still_fits(line, data.was, data.to) for line in lines):
        raise Problem(409, "ticket_changed", "This ticket has changed since. Look at it again.")
    kitchen.move_lines(lines, data.to)
    return ticket_dict(TICKETS.get(pk=ticket_id))


@router.post("/kitchen/lines/{int:line_id}/move", auth=needs("work_kitchen"))
@transaction.atomic
def move_line(request, line_id: int, data: StepIn):
    lines = lines_to_move(id=line_id, is_meal=False)
    kitchen.move_lines(lines, data.to)
    return ticket_dict(TICKETS.get(pk=lines[0].ticket_id))


class RefuseIn(Schema):
    reason: Reason
    sure: bool = False


@router.post("/kitchen/tickets/{int:ticket_id}/refuse", auth=needs("work_kitchen", "manage_orders"))
def refuse_ticket(request, ticket_id: int, data: RefuseIn):
    kitchen.refuse(request, ticket_id, data.reason, data.sure)
    return ticket_dict(TICKETS.get(pk=ticket_id))


class TalkIn(Schema):
    kind: TicketTalk.Kind
    text: Limited(300, 2)


TALKS = needs("work_kitchen", "take_orders", "manage_orders", "handle_guest_orders")


@router.post("/tickets/{int:ticket_id}/talk", auth=TALKS)
def talk(request, ticket_id: int, data: TalkIn):
    return talk_dict(kitchen.talk(request, ticket_id, data.kind, data.text))


class TalkAnswerIn(Schema):
    text: Limited(300, 1)


@router.post("/talks/{int:talk_id}/answer", auth=TALKS)
def answer_talk(request, talk_id: int, data: TalkAnswerIn):
    return talk_dict(kitchen.answer(request, talk_id, data.text))
