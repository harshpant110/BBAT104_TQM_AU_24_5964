"""Orders that other software or a delivery app sends us. What a dish costs, only our own menu says."""

import uuid
from typing import Annotated

from django.db import IntegrityError, transaction
from django.utils.crypto import salted_hmac
from ninja import Schema
from pydantic import Field

from guests.api import few_enough
from guests.orders import quote, refuse_if_paused
from guests.visitors import tidy_phone
from people.access import Problem
from people.fields import Limited, Phone
from restaurant import hours
from restaurant.models import Restaurant
from service.api import ItemIn
from service.kitchen import Wait, new_ticket
from service.models import Dish, Order

Number = Limited(40, 1)


class Wanted(Schema):
    """One dish, by its number here or by the code it has in our menu."""

    dish_id: int | None = None
    code: Limited(30) = ""
    quantity: Annotated[int, Field(ge=1, le=20)] = 1
    options: list[int] = Field(default=[], max_length=50)
    picks: list[int] = Field(default=[], max_length=20)
    half: bool = False
    note: Limited(200) = ""


class OrderIn(Schema):
    number: Number  # the other side's own number: sent again, it is the same order
    items: list[Wanted] = Field(min_length=1, max_length=50)
    name: Limited(120) = ""
    phone: Phone = ""
    note: Limited(200) = ""


def key_of(channel, number):
    """The same order always gets the same key, and nobody else can work it out."""
    return uuid.UUID(bytes=salted_hmac("restroflow.incoming", f"{channel}:{number}", algorithm="sha256").digest()[:16])


def find_dishes(items):
    """A dish we do not know stops the whole order: half a meal helps nobody."""
    codes = {code.lower(): id for id, code in Dish.objects.filter(is_active=True).exclude(code="").values_list("id", "code")}
    ids = set(Dish.objects.filter(is_active=True, id__in=[i.dish_id for i in items if i.dish_id]).values_list("id", flat=True))
    found, unknown = [], []
    for item in items:
        dish_id = item.dish_id if item.dish_id in ids else codes.get(item.code.lower()) if item.code and not item.dish_id else None
        if not dish_id:
            unknown.append(str(item.dish_id or item.code or "no code"))
            continue
        found.append(
            ItemIn(dish_id=dish_id, quantity=item.quantity, options=item.options, picks=item.picks, portion="half" if item.half else "", note=item.note)
        )
    if unknown:
        raise Problem(422, "unknown_dish", f"Not on our menu: {', '.join(unknown)}. The whole order was not taken.")
    return found


@transaction.atomic
def take(channel, data, *, source, came_from, waits, gst_by_app=False):
    key = key_of(channel, data.number)
    already = Order.objects.filter(key=key).first()
    if already:
        return already
    restaurant = Restaurant.current()
    refuse_if_paused(restaurant)
    if not hours.now_open():
        raise Problem(409, "closed_now", "The restaurant is closed now.")
    lines, _ = quote(few_enough(find_dishes(data.items)))
    try:
        with transaction.atomic():
            order = Order.objects.create(
                key=key, kind=Order.Kind.TAKEAWAY, source=source, day=restaurant.day_of(), guest_name=data.name, guest_phone=tidy_phone(data.phone),
                note=data.note, came_from=came_from, their_number=data.number, gst_by_app=gst_by_app,
            )  # fmt: skip
    except IntegrityError:  # the same order, arriving twice at the same moment
        return Order.objects.get(key=key)
    new_ticket(order, lines, key=key, waits_for=Wait.STAFF if waits else "")
    return order
