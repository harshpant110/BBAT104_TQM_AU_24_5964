import hashlib
import io
import warnings
from collections import Counter as Tally
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import Count, Max, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from PIL import Image, ImageOps
from pydantic import Field

from people.access import Problem, needs
from people.audit import changes, record
from people.fields import Day, GstRate, Limited, Name, Paise, Phone, Reason, Text
from people.models import Staff
from people.permissions import Role
from restaurant.models import Restaurant

from . import orders as rules
from .models import Category, Dish, FoodType, Option, OptionGroup, Order, OrderLine, Photo, Table, Ticket
from .views import menu_qr

router = Router()
S = OrderLine.Status

# ---------------------------------------------------------------- menu


def rate(value):
    return None if value is None else str(value)


def dish_dict(dish, full=False):
    data = {
        "id": dish.id,
        "category_id": dish.category_id,
        "name": dish.name,
        "description": dish.description,
        "price": dish.price,
        "food_type": dish.food_type,
        "is_available": dish.is_available,
        "photo": f"/menu/photo/{dish.photo_id}.webp" if dish.photo_id else None,
        "option_groups": [
            {
                "id": group.id,
                "name": group.name,
                "pick_min": group.pick_min,
                "pick_max": group.pick_max,
                "options": [{"id": o.id, "name": o.name, "price": o.price} for o in group.options.all()],
            }
            for group in dish.option_groups.all()
        ],
    }
    if full:
        data["gst_rate"] = rate(dish.gst_rate)
    return data


def menu_state(full=False):
    dishes = Dish.objects.filter(is_active=True, category__is_active=True).prefetch_related("option_groups__options")
    by_category = {}
    for dish in dishes:
        by_category.setdefault(dish.category_id, []).append(dish_dict(dish, full))
    return {
        "categories": [
            {"id": c.id, "name": c.name, "dishes": by_category.get(c.id, []), **({"gst_rate": rate(c.gst_rate)} if full else {})}
            for c in Category.objects.filter(is_active=True)
            if full or c.id in by_category
        ]
    }


@router.get("/menu", auth=needs("take_orders", "manage_menu"))
def read_menu(request):
    return menu_state()


@router.get("/menu/edit", auth=needs("manage_menu"))
def read_menu_to_edit(request):
    return menu_state(full=True)


class CategoryIn(Schema):
    name: Limited(80, 2)
    gst_rate: GstRate | None = None


def save_category(request, category, data, action):
    before = {"name": category.name, "gst_rate": rate(category.gst_rate)}
    category.name, category.gst_rate = data.name, data.gst_rate
    try:
        with transaction.atomic():
            category.save()
    except IntegrityError:
        raise Problem(409, "name_taken", "There is already a category with this name.", {"name": "Already used."}) from None
    changed = changes(before, {"name": category.name, "gst_rate": rate(category.gst_rate)})
    if changed:
        record(request, action, subject=category, **changed)
    return menu_state(full=True)


@router.post("/menu/categories", auth=needs("manage_menu"))
@transaction.atomic
def add_category(request, data: CategoryIn):
    last = Category.objects.aggregate(last=Max("position"))["last"] or 0
    return save_category(request, Category(position=last + 1), data, "category_added")


@router.put("/menu/categories/{int:category_id}", auth=needs("manage_menu"))
@transaction.atomic
def change_category(request, category_id: int, data: CategoryIn):
    category = get_object_or_404(Category.objects.select_for_update(), pk=category_id, is_active=True)
    return save_category(request, category, data, "category_changed")


@router.post("/menu/categories/{int:category_id}/remove", auth=needs("manage_menu"))
@transaction.atomic
def remove_category(request, category_id: int):
    category = get_object_or_404(Category.objects.select_for_update(), pk=category_id, is_active=True)
    if category.dishes.filter(is_active=True).exists():
        raise Problem(409, "not_empty", "Move or remove the dishes in this category first.")
    category.is_active = False
    category.save(update_fields=["is_active"])
    record(request, "category_removed", subject=category)
    return menu_state(full=True)


class SortIn(Schema):
    ids: list[int] = Field(max_length=500)


@router.put("/menu/order", auth=needs("manage_menu"))
@transaction.atomic
def sort_categories(request, data: SortIn):
    return sort(request, Category.objects.filter(is_active=True), data.ids, "categories")


@router.put("/menu/categories/{int:category_id}/order", auth=needs("manage_menu"))
@transaction.atomic
def sort_dishes(request, category_id: int, data: SortIn):
    category = get_object_or_404(Category, pk=category_id, is_active=True)
    return sort(request, category.dishes.filter(is_active=True), data.ids, str(category))


def sort(request, rows, ids, what):
    found = {row.id: row for row in rows.select_for_update()}
    if set(found) != set(ids) or len(ids) != len(found):
        raise Problem(409, "menu_changed", "Someone else changed the menu. Look again and retry.")
    for position, row_id in enumerate(ids, start=1):
        if found[row_id].position != position:
            found[row_id].position = position
            found[row_id].save(update_fields=["position"])
    record(request, "menu_sorted", subject=what)
    return menu_state(full=True)


class OptionIn(Schema):
    name: Limited(60, 1)
    price: Paise = 0


class OptionGroupIn(Schema):
    name: Limited(60, 1)
    pick_min: Annotated[int, Field(ge=0, le=20)] = 0
    pick_max: Annotated[int, Field(ge=1, le=20)] = 1
    options: list[OptionIn] = Field(min_length=1, max_length=30)


class DishIn(Schema):
    category_id: int
    name: Name
    description: Limited(500) = ""
    price: Paise
    food_type: FoodType
    gst_rate: GstRate | None = None
    option_groups: list[OptionGroupIn] = Field(default=[], max_length=10)


def options_as_text(dish):
    return "; ".join(
        f"{g.name} ({g.pick_min}-{g.pick_max}): " + ", ".join(f"{o.name} +{o.price / 100:g}" for o in g.options.all())
        for g in dish.option_groups.all()
    )


def dish_state(dish):
    return {
        "category": str(dish.category), "name": dish.name, "description": dish.description, "price": dish.price / 100,
        "food_type": dish.food_type, "gst_rate": rate(dish.gst_rate), "options": options_as_text(dish),
    }  # fmt: skip


def save_dish(request, dish, data, action):
    before = dish_state(dish) if dish.pk else {}
    for group in data.option_groups:
        if not group.pick_min <= group.pick_max or group.pick_min > len(group.options):
            raise Problem(422, "bad_options", f"“{group.name}” asks for more choices than it has.", {"option_groups": group.name})
    dish.category = get_object_or_404(Category, pk=data.category_id, is_active=True)
    for field in ("name", "description", "price", "food_type", "gst_rate"):
        setattr(dish, field, getattr(data, field))
    dish.save()
    # Orders keep their own copy of the options, so the questions can simply be written again.
    dish.option_groups.all().delete()
    for g, group in enumerate(data.option_groups):
        saved = OptionGroup.objects.create(dish=dish, name=group.name, pick_min=group.pick_min, pick_max=group.pick_max, position=g)
        Option.objects.bulk_create(Option(group=saved, name=o.name, price=o.price, position=i) for i, o in enumerate(group.options))
    dish = Dish.objects.prefetch_related("option_groups__options").get(pk=dish.pk)
    after = dish_state(dish)
    changed = changes(before, after) if before else {"price": after["price"], "category": after["category"]}
    if changed:
        record(request, action, subject=dish, **changed)
    return dish_dict(dish, full=True)


@router.post("/menu/dishes", auth=needs("manage_menu"))
@transaction.atomic
def add_dish(request, data: DishIn):
    last = Dish.objects.filter(category_id=data.category_id).aggregate(last=Max("position"))["last"] or 0
    return save_dish(request, Dish(position=last + 1), data, "dish_added")


def dish_to_change(dish_id):
    return get_object_or_404(Dish.objects.select_for_update(of=("self",)), pk=dish_id, is_active=True)


@router.put("/menu/dishes/{int:dish_id}", auth=needs("manage_menu"))
@transaction.atomic
def change_dish(request, dish_id: int, data: DishIn):
    return save_dish(request, dish_to_change(dish_id), data, "dish_changed")


@router.post("/menu/dishes/{int:dish_id}/remove", auth=needs("manage_menu"))
@transaction.atomic
def remove_dish(request, dish_id: int):
    dish = dish_to_change(dish_id)
    dish.is_active = False
    dish.save(update_fields=["is_active"])
    record(request, "dish_removed", subject=dish)
    return {"removed": True}


PHOTO_LIMIT = 12 * 1024 * 1024


@router.put("/menu/dishes/{int:dish_id}/photo", auth=needs("manage_menu"))
@transaction.atomic
def change_photo(request, dish_id: int):
    dish = dish_to_change(dish_id)
    raw = request.read(PHOTO_LIMIT + 1)
    if len(raw) > PHOTO_LIMIT:
        raise Problem(413, "too_big", "This photo is over 12 MB. Choose a smaller one.")
    old, dish.photo = dish.photo_id, square_photo(raw)
    dish.save(update_fields=["photo"])
    drop_unused_photo(old)
    record(request, "dish_photo_changed", subject=dish)
    return dish_dict(dish, full=True)


@router.post("/menu/dishes/{int:dish_id}/photo/remove", auth=needs("manage_menu"))
@transaction.atomic
def remove_photo(request, dish_id: int):
    dish = dish_to_change(dish_id)
    old, dish.photo = dish.photo_id, None
    dish.save(update_fields=["photo"])
    drop_unused_photo(old)
    record(request, "dish_photo_changed", subject=dish)
    return dish_dict(dish, full=True)


def drop_unused_photo(code):
    if code and not Dish.objects.filter(photo_id=code).exists():
        Photo.objects.filter(pk=code).delete()


def square_photo(raw):
    """Draws the picture again as a square WebP: this drops hidden data such as the place it was taken."""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            picture = Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"])
            picture = ImageOps.exif_transpose(picture).convert("RGB")
            picture = ImageOps.fit(picture, (800, 800))
    except Exception:  # a broken picture can fail in many ways; none of them is our fault
        raise Problem(422, "not_a_photo", "This file is not a photo we can read. Use a JPEG, PNG or WebP.") from None
    out = io.BytesIO()
    picture.save(out, "WEBP", quality=80)
    data = out.getvalue()
    return Photo.objects.get_or_create(code=hashlib.sha256(data).hexdigest(), defaults={"data": data})[0]


@router.get("/dishes", auth=needs("mark_availability"))
def list_dishes(request):
    """The kitchen's list: names only, no prices."""
    return {
        "categories": [
            {
                "id": c.id,
                "name": c.name,
                "dishes": [
                    {"id": d.id, "name": d.name, "food_type": d.food_type, "is_available": d.is_available}
                    for d in c.dishes.all()
                    if d.is_active
                ],
            }
            for c in Category.objects.filter(is_active=True).prefetch_related("dishes")
        ]
    }


class AvailabilityIn(Schema):
    is_available: bool


@router.put("/dishes/{int:dish_id}/availability", auth=needs("mark_availability"))
@transaction.atomic
def mark_availability(request, dish_id: int, data: AvailabilityIn):
    dish = dish_to_change(dish_id)
    if dish.is_available != data.is_available:
        dish.is_available = data.is_available
        dish.save(update_fields=["is_available"])
        record(request, "dish_available" if data.is_available else "dish_sold_out", subject=dish)
    return {"id": dish.id, "is_available": dish.is_available}


# ---------------------------------------------------------------- tables


@router.get("/tables", auth=needs("take_orders", "watch_service", "manage_tables"))
def list_tables(request):
    user = request.user
    open_orders = {o.table_id: o for o in Order.objects.filter(status="open", table__isnull=False).prefetch_related("lines")}
    mine = set(rules.visible_orders(user).filter(status="open").values_list("id", flat=True))
    tables = []
    for table in Table.objects.filter(is_active=True).select_related("waiter"):
        order = open_orders.get(table.id)
        tables.append(
            {
                "id": table.id,
                "name": table.name,
                "section": table.section,
                "seats": table.seats,
                "state": "blocked" if table.blocked_reason else "busy" if order else "free",
                "blocked_reason": table.blocked_reason,
                "waiter": person(table.waiter),
                "is_mine": table.waiter_id == user.id,
                # Someone else's order shows only as "busy".
                "order": brief(order) if order and order.id in mine else None,
            }
        )
    return {"tables": tables}


def person(staff):
    return {"id": staff.id, "name": staff.full_name} if staff else None


def brief(order):
    return {
        "id": order.id, "guests": order.guests, "opened_at": order.opened_at, "progress": progress(order),
        "bill_asked": bool(order.bill_asked_at), "is_billed": order.is_billed,
    }  # fmt: skip


def progress(order):
    """How many plates are at each step."""
    tally = Tally()
    for line in order.lines.all():
        if line.status != S.CANCELLED:
            tally["kitchen" if line.status in rules.IN_KITCHEN else str(line.status)] += line.quantity
    return {step: tally[step] for step in ("kitchen", "ready", "served")}


class TableIn(Schema):
    name: Limited(20, 1)
    section: Limited(40) = ""
    seats: Annotated[int, Field(ge=1, le=100)]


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


@router.post("/tables/{int:table_id}/remove", auth=needs("manage_tables"))
@transaction.atomic
def remove_table(request, table_id: int):
    table = table_to_change(table_id)
    refuse_if_busy(table)
    table.is_active = False
    table.save(update_fields=["is_active"])
    record(request, "table_removed", subject=table)
    return list_tables(request)


def refuse_if_busy(table):
    if table.orders.filter(status="open").exists():
        raise Problem(409, "table_busy", f"{table} has an open order. Finish or move it first.")


class BlockIn(Schema):
    reason: Reason


@router.post("/tables/{int:table_id}/block", auth=needs("manage_tables"))
@transaction.atomic
def block_table(request, table_id: int, data: BlockIn):
    table = table_to_change(table_id)
    refuse_if_busy(table)
    table.blocked_reason = data.reason
    table.save(update_fields=["blocked_reason"])
    record(request, "table_blocked", subject=table, reason=data.reason)
    return list_tables(request)


@router.post("/tables/{int:table_id}/unblock", auth=needs("manage_tables"))
@transaction.atomic
def unblock_table(request, table_id: int):
    table = table_to_change(table_id)
    if table.blocked_reason:
        table.blocked_reason = ""
        table.save(update_fields=["blocked_reason"])
        record(request, "table_unblocked", subject=table)
    return list_tables(request)


class AssignIn(Schema):
    table_ids: list[int] = Field(min_length=1, max_length=200)
    waiter_id: int | None


@router.post("/tables/assign", auth=needs("manage_tables"))
@transaction.atomic
def assign_tables(request, data: AssignIn):
    waiter = rules.waiter_for(data.waiter_id) if data.waiter_id else None
    tables = list(Table.objects.select_for_update().filter(id__in=data.table_ids, is_active=True).order_by("id"))
    for table in tables:
        table.waiter = waiter
        table.save(update_fields=["waiter"])
    names = ", ".join(table.name for table in tables)
    record(request, "tables_assigned", subject=waiter.full_name if waiter else "Nobody", tables=names)
    return list_tables(request)


@router.get("/waiters", auth=needs("manage_tables", "manage_orders", "watch_service"))
def list_waiters(request):
    people = Staff.objects.filter(is_active=True, role__in=rules.CAN_ANSWER)
    return {"waiters": [{**person(p), "role": p.role} for p in people if p.can("take_orders")]}


# ---------------------------------------------------------------- orders


def line_dict(line):
    return {
        "id": line.id, "ticket_id": line.ticket_id, "dish_id": line.dish_id, "name": line.name, "food_type": line.food_type,
        "options": line.options, "unit_price": line.unit_price, "quantity": line.quantity, "amount": line.amount,
        "note": line.note, "status": line.status, "cancel_reason": line.cancel_reason,
    }  # fmt: skip


def total(order):
    """Dishes only, before discounts and GST. The bill works out the rest."""
    return sum(line.amount for line in order.lines.all() if line.status != S.CANCELLED)


def order_row(order, user):
    return {
        "id": order.id,
        "kind": order.kind,
        "status": order.status,
        "place": order.place,
        "table_id": order.table_id,
        "waiter": person(order.waiter),
        "is_mine": order.waiter_id == user.id,
        "opened_at": order.opened_at,
        "closed_at": order.closed_at,
        "guests": order.guests,
        # The Owner never sees who the guests are.
        "guest_name": "" if user.role == Role.OWNER else order.guest_name,
        "progress": progress(order),
        "total": total(order),
        "bill_asked": bool(order.bill_asked_at),
        "is_billed": order.is_billed,
        "is_paid": order.is_paid,
    }


def order_dict(order, user):
    order = Order.objects.select_related("table", "waiter").prefetch_related("lines", "tickets").get(pk=order.pk)
    return {
        **order_row(order, user),
        "guest_phone": "" if user.role == Role.OWNER else order.guest_phone,
        "cancel_reason": order.cancel_reason,
        "can_change": order.status == "open" and (order.waiter_id == user.id or user.can("manage_orders")),
        "tickets": [
            {
                "id": t.id,
                "number": t.number,
                "sent_at": t.sent_at,
                "is_priority": t.is_priority,
                "lines": [line_dict(line) for line in order.lines.all() if line.ticket_id == t.id],
            }
            for t in order.tickets.all()
        ],
    }


SEES_ORDERS = needs("take_orders", "watch_service", "manage_orders")
PAGE = 50


@router.get("/orders", auth=SEES_ORDERS)
def list_orders(
    request, status: Literal["", "open", "closed", "cancelled"] = "", waiter: int | None = None, table: int | None = None,
    since: Day | None = None, until: Day | None = None, text: Limited(60) = "", page: int = 1,
):  # fmt: skip
    found = rules.search_orders(request.user, status=status, waiter=waiter, table=table, since=since, until=until, text=text)
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(found[start : start + PAGE + 1])
    return {"orders": [order_row(o, request.user) for o in rows[:PAGE]], "more": len(rows) > PAGE}


class OrderIn(Schema):
    key: UUID
    kind: Order.Kind
    table_id: int | None = None
    waiter_id: int | None = None
    guests: Annotated[int, Field(ge=1, le=200)] | None = None
    guest_name: Limited(120) = ""
    guest_phone: Phone = ""


@router.post("/orders", auth=needs("take_orders"))
def open_order(request, data: OrderIn):
    return order_dict(rules.open_order(request, **data.dict()), request.user)


@router.get("/orders/{int:order_id}", auth=SEES_ORDERS)
def read_order(request, order_id: int):
    return order_dict(get_object_or_404(rules.visible_orders(request.user), pk=order_id), request.user)


class ItemIn(Schema):
    dish_id: int
    quantity: Annotated[int, Field(ge=1, le=99)]
    options: list[int] = Field(default=[], max_length=50)
    note: Limited(200) = ""


class TicketIn(Schema):
    key: UUID
    items: list[ItemIn] = Field(min_length=1, max_length=100)
    is_priority: bool = False


CHANGES_ORDERS = needs("take_orders", "manage_orders")


@router.post("/orders/{int:order_id}/send", auth=CHANGES_ORDERS)
def send_to_kitchen(request, order_id: int, data: TicketIn):
    ticket = rules.send_to_kitchen(request, order_id, key=data.key, items=data.items, is_priority=data.is_priority)
    return order_dict(ticket.order, request.user)


class ServeIn(Schema):
    line_ids: list[int] | None = Field(default=None, max_length=200)


@router.post("/orders/{int:order_id}/serve", auth=CHANGES_ORDERS)
def serve(request, order_id: int, data: ServeIn):
    return order_dict(rules.serve(request, order_id, data.line_ids), request.user)


@router.post("/orders/{int:order_id}/ask-bill", auth=CHANGES_ORDERS)
def ask_for_bill(request, order_id: int):
    return order_dict(rules.ask_for_bill(request, order_id), request.user)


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


class WaiterIn(Schema):
    waiter_id: int


@router.post("/orders/{int:order_id}/waiter", auth=needs("manage_orders"))
def give_to_waiter(request, order_id: int, data: WaiterIn):
    return order_dict(rules.give_to_waiter(request, order_id, data.waiter_id), request.user)


class MoveIn(Schema):
    table_id: int


@router.post("/orders/{int:order_id}/table", auth=needs("manage_orders"))
def move_to_table(request, order_id: int, data: MoveIn):
    return order_dict(rules.move_to_table(request, order_id, data.table_id), request.user)


@router.get("/today", auth=needs("watch_service"))
def read_today(request):
    """The Manager's and Owner's overview of the running service."""
    restaurant = Restaurant.current()
    orders = Order.objects.filter(day=restaurant.day_of())
    late = timezone.now() - timedelta(minutes=restaurant.kitchen_target_minutes)
    tables = Table.objects.filter(is_active=True).aggregate(
        blocked=Count("id", filter=~Q(blocked_reason=""), distinct=True),
        busy=Count("id", filter=Q(orders__status="open"), distinct=True),
        all=Count("id", distinct=True),
    )
    waiting = OrderLine.objects.filter(status__in=rules.IN_KITCHEN)
    return {
        "orders": {
            "open": Order.objects.filter(status="open").count(),
            "takeaway": Order.objects.filter(status="open", kind="takeaway").count(),
            "closed": orders.filter(status="closed").count(),
            "cancelled": orders.filter(status="cancelled").count(),
        },
        "tables": {**tables, "free": tables["all"] - tables["busy"] - tables["blocked"]},
        "kitchen": {
            "new": tickets_with(S.NEW),
            "cooking": tickets_with(S.ACCEPTED, S.COOKING),
            "ready": tickets_with(S.READY),
            "late": waiting.filter(ticket__sent_at__lt=late).values("ticket").distinct().count(),
            "plates": sum(waiting.values_list("quantity", flat=True)),
        },
    }


def tickets_with(*statuses):
    return OrderLine.objects.filter(status__in=statuses).values("ticket").distinct().count()


# ---------------------------------------------------------------- kitchen


def ticket_dict(ticket):
    """What the kitchen sees: dishes, quantities, notes and where they go. No prices, no names of people."""
    return {
        "id": ticket.id,
        "number": ticket.number,
        "place": ticket.order.place if ticket.order.table_id else f"Takeaway {ticket.order_id}",
        "sent_at": ticket.sent_at,
        "is_priority": ticket.is_priority,
        "lines": [
            {
                "id": line.id, "name": line.name, "food_type": line.food_type, "quantity": line.quantity,
                "options": [option["name"] for option in line.options], "note": line.note, "status": line.status,
            }
            for line in ticket.lines.all()
        ],
    }  # fmt: skip


@router.get("/kitchen", auth=needs("work_kitchen"))
def read_kitchen(request):
    active = OrderLine.objects.filter(status__in=rules.STEPS).values("ticket")
    tickets = Ticket.objects.filter(id__in=active).select_related("order__table").prefetch_related("lines")
    return {
        "now": timezone.now(),
        "target_minutes": Restaurant.current().kitchen_target_minutes,
        "tickets": [ticket_dict(ticket) for ticket in tickets],
    }


@router.get("/kitchen/tickets/{int:ticket_id}", auth=needs("work_kitchen", "manage_orders"))
def read_ticket(request, ticket_id: int):
    return ticket_dict(get_object_or_404(Ticket, pk=ticket_id))


class StepIn(Schema):
    to: Literal["new", "accepted", "cooking", "ready"]


def lines_to_move(**where):
    """Locks the order first, like every other change to an order."""
    line = OrderLine.objects.filter(**where).first()
    if not line:
        raise Problem(404, "not_found", "That was not found.")
    Order.objects.select_for_update(of=("self",)).get(pk=line.order_id)
    return OrderLine.objects.filter(**where)


@router.post("/kitchen/tickets/{int:ticket_id}/move", auth=needs("work_kitchen"))
@transaction.atomic
def move_ticket(request, ticket_id: int, data: StepIn):
    rules.move_lines(lines_to_move(ticket_id=ticket_id), data.to)
    return ticket_dict(Ticket.objects.get(pk=ticket_id))


@router.post("/kitchen/lines/{int:line_id}/move", auth=needs("work_kitchen"))
@transaction.atomic
def move_line(request, line_id: int, data: StepIn):
    lines = lines_to_move(id=line_id)
    rules.move_lines(lines, data.to)
    return ticket_dict(Ticket.objects.get(pk=lines[0].ticket_id))


@router.get("/menu/qr.svg", auth=needs("manage_menu", "edit_restaurant"))
def read_menu_qr(request):
    return menu_qr()
