"""The kiosk: a touch screen in the restaurant where guests order by themselves and pay at the counter.

Whoever has its secret address can order there. So the Owner can replace the address, and hears about it when far more orders
come in than people can type.
"""

from datetime import timedelta
from typing import Literal
from uuid import UUID

from django.conf import settings
from django.db import IntegrityError, transaction
from ninja import Router, Schema

from people.access import Problem, needs
from people.audit import record
from people.fields import Paise
from restaurant.api import read, save
from restaurant.models import Restaurant
from restaurant.qr import qr_code
from restaurant.words import rupees
from service.kitchen import Wait, new_ticket
from service.models import Order, new_code

from .api import BasketIn, few_enough, photo_url
from .models import SitePhoto
from .orders import quote, refuse_if_paused
from .visitors import Guest, slow_down

router = Router()
OWNER = needs("edit_restaurant")
MANY, WITHIN, AGAIN = 10, timedelta(minutes=5), timedelta(minutes=30)


def kiosk(code):
    restaurant = Restaurant.current()
    if not restaurant.kiosk_ways or code != restaurant.kiosk_code:
        raise Problem(404, "not_found", "This kiosk is switched off or has a new address.")
    return restaurant


def ways(restaurant):
    return ["dine_in", "takeaway"] if restaurant.kiosk_ways == "both" else [restaurant.kiosk_ways]


@router.get("/site/kiosk/{code}", auth=Guest())
def read_kiosk(request, code: str):
    restaurant = kiosk(code)
    logo = SitePhoto.objects.filter(place="logo", is_shown=True).first()
    return {"name": restaurant.name, "logo": photo_url(logo) if logo else None, "ways": ways(restaurant), "is_paused": restaurant.is_paused}


class KioskOrderIn(BasketIn):
    key: UUID
    kind: Literal["dine_in", "takeaway"]
    total: Paise


def number_dict(order, total):
    return {"id": order.id, "number": order.number, "code": qr_code(order.number), "total": total, "waits": order.tickets.filter(waits_for=Wait.STAFF).exists()}


@router.post("/site/kiosk/{code}/orders", auth=Guest())
@transaction.atomic
def order_at_kiosk(request, code: str, data: KioskOrderIn):
    from devices.printing import number_is_in

    restaurant = kiosk(code)
    already = Order.objects.filter(key=data.key, source=Order.Source.KIOSK).first()
    if already:
        return number_dict(already, data.total)
    slow_down(request, "kiosk", 100)
    if data.kind not in ways(restaurant):
        raise Problem(409, "not_this_way", "That is not possible here any more. Please start again.")
    refuse_if_paused(restaurant)
    lines, sums = quote(few_enough(data.items), here=True)
    if sums.total != data.total:
        raise Problem(409, "total_changed", f"A price changed. The total is now {rupees(sums.total)}.")
    try:
        with transaction.atomic():
            order = Order.objects.create(key=data.key, kind=data.kind, source=Order.Source.KIOSK, day=restaurant.day_of())
    except IntegrityError:  # the same tap, arriving twice at the same moment
        raise Problem(409, "try_again", "Please try again.") from None
    new_ticket(order, lines, key=data.key, waits_for=Wait.STAFF if restaurant.takeaway_waits else "")
    number_is_in(order)
    return number_dict(order, sums.total)


def bursts(since, until):
    """When far more orders came from the kiosk than guests can type, at most once in half an hour: (day, moment, how many)."""
    rows = list(Order.objects.filter(source="kiosk", day__range=(since, until)).order_by("opened_at", "id").values_list("day", "opened_at"))
    found = []
    for i in range(MANY - 1, len(rows)):
        day, at = rows[i]
        if at - rows[i - MANY + 1][1] <= WITHIN and (not found or at - found[-1][1] >= AGAIN):
            found.append((day, at))
    return found


# ---------------------------------------------------------------- the Owner


class KioskIn(Schema):
    kiosk_ways: Literal["", "dine_in", "takeaway", "both"]


def kiosk_dict():
    restaurant = Restaurant.current()
    link = f"{settings.PUBLIC_URL}/kiosk/{restaurant.kiosk_code}" if restaurant.kiosk_ways else None
    return {**read(KioskIn), "waits": restaurant.takeaway_waits, "link": link, "qr": link and qr_code(link)}


@router.get("/kiosk", auth=OWNER)
def read_settings(request):
    return kiosk_dict()


@router.put("/kiosk", auth=OWNER)
@transaction.atomic
def change_settings(request, data: KioskIn):
    save(request, data, "kiosk_changed")
    Restaurant.objects.filter(pk=1, kiosk_code="").update(kiosk_code=new_code())
    return kiosk_dict()


@router.post("/kiosk/new-address", auth=OWNER)
@transaction.atomic
def new_address(request):
    """The old address stops at once: for when it got around."""
    Restaurant.objects.filter(pk=1).update(kiosk_code=new_code())
    record(request, "kiosk_changed", subject=Restaurant.current(), new_address=True)
    return kiosk_dict()
