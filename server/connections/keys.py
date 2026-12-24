"""What other software can do here with a key that the Owner made for it."""

from datetime import timedelta
from typing import Annotated

from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import AwareDatetime, Field

from guests.api import read_guest_menu, short_order, with_lines
from guests.visitors import hashed, tidy_phone
from people import limits
from people.access import Problem
from people.fields import Day, Email, Limited, Name, Phone
from guests.models import Customer
from regulars.models import Letter
from restaurant.models import Restaurant
from service.bookings import book_online, online_times
from service.models import Dish, Order

from .incoming import Number, OrderIn, key_of, take
from .models import Key

router = Router()
RIGHTS = {
    "menu": "Read the menu",
    "read_orders": "Read orders",
    "make_orders": "Make orders",
    "book": "Make bookings",
    "personal": "See names and phone numbers",
    "letters": "Send messages to customers from your lists, with names and phone numbers",
}
A_MINUTE = 120  # calls


class ByKey:
    """The gate for other software. Never looks at who is signed in."""

    def __init__(self, right):
        self.right = right

    def __call__(self, request):
        now = timezone.now()
        key = Key.objects.filter(secret_hash=hashed(request.headers.get("Authorization", "").removeprefix("Bearer ")), is_on=True, ends_on__gte=timezone.localdate()).first()
        if not key:
            raise Problem(401, "wrong_key", "This key is wrong, switched off or has ended.")
        if self.right not in key.rights:
            raise Problem(403, "not_allowed", f"This key may not do that. It needs: {RIGHTS[self.right]}.")
        if limits.too_many(f"key:{key.id}", A_MINUTE, timedelta(minutes=1)):
            raise Problem(429, "slow_down", f"At most {A_MINUTE} calls a minute.")
        limits.count(f"key:{key.id}")
        if not key.used_at or key.used_at < now - timedelta(minutes=1):
            Key.objects.filter(pk=key.pk).update(used_at=now)
        request.key = key
        return True


@router.get("/connect/menu", auth=ByKey("menu"))
def read_menu(request):
    """What guests can have now, with the prices for takeaway, in paise and before GST."""
    codes = dict(Dish.objects.exclude(code="").values_list("id", "code"))
    menu = read_guest_menu(request)
    for category in menu["categories"]:
        for dish in category["dishes"]:
            dish["code"] = codes.get(dish["id"], "")
    return {**menu, "gst_rate": f"{Restaurant.current().gst_rate:f}" if Restaurant.current().charges_gst else None}


def order_dict(order, personal=False):
    return {
        **short_order(order), "source": order.source, "came_from": order.came_from, "their_number": order.their_number, "status": order.status,
        "lines": [
            {"dish_id": line.dish_id, "name": line.name, "quantity": line.quantity, "amount": line.amount, "status": line.status}
            for line in order.lines.all() if not line.part_of_id
        ],
        **({"name": order.guest_name, "phone": order.guest_phone} if personal else {}),
    }  # fmt: skip


@router.get("/connect/orders", auth=ByKey("read_orders"))
def list_orders(request, day: Day | None = None, after: int = 0):
    """The orders of one working day, 100 at a time: `after` is the last number you have."""
    found = with_lines(Order.objects.filter(day=day or Restaurant.current().day_of(), id__gt=after).order_by("id"))[:100]
    return {"orders": [order_dict(order, "personal" in request.key.rights) for order in found]}


@router.get("/connect/orders/{int:order_id}", auth=ByKey("read_orders"))
def read_order(request, order_id: int):
    return order_dict(get_object_or_404(with_lines(Order.objects), pk=order_id), "personal" in request.key.rights)


@router.post("/connect/orders", auth=ByKey("make_orders"))
def make_order(request, data: OrderIn):
    """A takeaway order at our prices, paid at the counter. It waits for staff when takeaway orders do."""
    order = take(f"key {request.key.id}", data, source=Order.Source.SOFTWARE, came_from=request.key.name, waits=Restaurant.current().takeaway_waits)
    return order_dict(with_lines(Order.objects).get(pk=order.pk))


@router.get("/connect/letters/{int:letter_id}", auth=ByKey("letters"))
def read_letter(request, letter_id: int):
    """One message, and who gets it: for a program that sends SMS or WhatsApp. Whoever said no since then is not in it."""
    letter = get_object_or_404(Letter, pk=letter_id, way=Letter.Way.PHONE)
    people = Customer.objects.filter(letters__letter=letter, no_adverts=False, is_active=True).exclude(phone="").order_by("id")
    return {"id": letter.id, "text": letter.text, "people": list(people.values("name", "phone"))}


@router.get("/connect/booking-times", auth=ByKey("book"))
def read_times(request, day: Day, guests: Annotated[int, Field(ge=1, le=500)]):
    found = online_times(day, guests) if Restaurant.current().online_bookings else None
    return {"times": found.times if found else [], "reason": found.reason if found else "off"}


class BookingIn(Schema):
    number: Number
    starts_at: AwareDatetime
    guests: Annotated[int, Field(ge=1, le=500)]
    name: Name
    phone: Annotated[Phone, Field(min_length=7)]
    email: Email = ""
    note: Limited(300) = ""


@router.post("/connect/bookings", auth=ByKey("book"))
def make_booking(request, data: BookingIn):
    """By the same rules as on our website."""
    values = data.dict(exclude={"number"}) | {"phone": tidy_phone(data.phone), "email": data.email.lower()}
    booking = book_online(key=key_of(f"booking {request.key.id}", data.number), **values)
    return {"id": booking.id, "code": booking.code, "status": booking.status, "starts_at": booking.starts_at, "guests": booking.guests}
