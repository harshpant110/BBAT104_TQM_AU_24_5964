"""The customer screen: it shows the order while it is typed, the total with a UPI code, a thank-you, and adverts when nothing happens.

The till sends which basket or bill to show. The screen asks every second or so, and reads a bill fresh each time, so it always shows
what is really still to pay.
"""

import hashlib
import re
from datetime import timedelta
from typing import Annotated

from django.conf import settings
from django.db import transaction
from django.db.models import BinaryField, F, Func, Max, Q
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import cache_control
from ninja import Router, Schema
from pydantic import Field

from guests.api import photo_url, sums_dict
from guests.models import SitePhoto
from guests.visitors import Guest
from money import bills, upi
from money.models import Bill
from people.access import Problem, needs
from people.audit import record
from people.fields import Day, Limited
from restaurant.api import read as read_settings
from restaurant.api import save
from restaurant.models import Restaurant
from restaurant.qr import qr_code
from service.api import ItemIn
from service.menu import drop_unused_photo, keep_photo, read_upload
from service.models import new_code
from service.orders import priced_lines

from .models import Advert, Clip, CustomerScreen

router = Router()
KEPT = timedelta(minutes=3)  # a UPI code stays this long, also when the cashier goes on with something else
STALE = timedelta(minutes=30)  # a till that was switched off leaves nothing behind for longer
MOST_SCREENS, MOST_ADVERTS, CLIP_LIMIT = 20, 40, 25 * 1024 * 1024

# ---------------------------------------------------------------- what the till sends


class ShowIn(Schema):
    """A basket that is being typed, a bill, or nothing."""

    items: list[ItemIn] = Field(default=[], max_length=100)
    bill_id: int | None = None
    amount: Annotated[int, Field(ge=0, le=100_000_000)] = 0  # what this guest pays now, when several share a bill
    paying: bool = False  # the cashier is taking the payment: show the UPI code


@router.put("/customer-screens/{int:screen_id}/show", auth=needs("take_payments"))
@transaction.atomic
def show(request, screen_id: int, data: ShowIn):
    screen = get_object_or_404(CustomerScreen.objects.select_for_update(), pk=screen_id, is_on=True)
    now = timezone.now()
    if data.bill_id:
        shows = {"bill": data.bill_id, "amount": data.amount}
    elif data.items:
        lines, sums, _ = bills.work_out_with(priced_lines(data.items), bills.happy_now())
        shows = {"lines": [line_dict(line) for line in lines], "sums": sums_dict(sums), "paying": data.paying}
    else:
        shows = {}
        if has_code(screen.shows) and screen.shown_at > now - KEPT:
            shows = {**screen.shows, "until": (screen.shown_at + KEPT).isoformat()}
        CustomerScreen.objects.filter(pk=screen.pk).update(shows=shows)
        return {"shown": bool(shows)}
    if shows != screen.shows:
        screen.shows, screen.shown_at = shows, now
        screen.save(update_fields=["shows", "shown_at"])
    return {"shown": True}


def line_dict(line):
    return {"name": line.name, "options": [option["name"] for option in line.options], "quantity": line.quantity, "amount": line.amount}


def has_code(shows):
    return bool(Restaurant.current().upi_address and (shows.get("paying") or shows.get("bill")))


# ---------------------------------------------------------------- what the screen shows


def now_on(screen, restaurant):
    """The order, the bill or the thank-you, or nothing."""
    shows, now = screen.shows, timezone.now()
    if not shows or screen.shown_at < now - STALE or shows.get("until", "9") < now.isoformat():
        return None
    if "bill" not in shows:
        total = shows["sums"]["total"]
        return {
            "kind": "order", "lines": shows["lines"], "sums": shows["sums"], "due": total,
            "upi": upi.code(total, f"Order at {restaurant.name}") if shows["paying"] else None,
        }  # fmt: skip
    bill = bills.with_due(Bill.objects.select_related("order")).filter(pk=shows["bill"]).exclude(status="cancelled").first()
    if not bill:
        return None
    if bill.status == "draft":
        lines, sums, _ = bills.work_out_draft(bill)
        return {"kind": "order", "lines": [line_dict(line) for line in lines], "sums": sums_dict(sums), "due": sums.total, "upi": None}
    if bill.due <= 0:
        paid_at = bill.payments.aggregate(at=Max("at"))["at"] or bill.issued_at
        return {"kind": "thanks"} if paid_at > now - timedelta(seconds=restaurant.screen_thanks_seconds) else None
    amount = min(shows["amount"], 2 * bill.due) or bill.due  # with a tip it can be a little more
    return {
        "kind": "bill", "lines": [line_dict(line) for line in bill.lines.all()], "due": bill.due, "upi": upi.code(amount, str(bill)),
        "sums": {
            "dishes": bill.items_total, "discount": bill.discount, "service_charge": bill.service_charge, "rounding": bill.rounding, "total": bill.total,
            "taxes": [{"rate": f"{t.rate:f}", "cgst": t.cgst, "sgst": t.sgst, "igst": t.igst} for t in bill.taxes.all()],
        },
    }  # fmt: skip


@router.get("/site/screens/{code}", auth=Guest())
def read_screen(request, code: str):
    screen = CustomerScreen.objects.filter(code=code, is_on=True).first()
    if not screen:
        raise Problem(404, "not_found", "This screen has a new address. Ask a Manager for it.")
    now, restaurant = timezone.now(), Restaurant.current()
    if not screen.seen_at or screen.seen_at < now - timedelta(seconds=20):
        CustomerScreen.objects.filter(pk=screen.pk).update(seen_at=now)
    today = restaurant.day_of()
    adverts = Advert.objects.filter(is_on=True).filter(Q(screen=None) | Q(screen=screen))
    adverts = adverts.filter(Q(first_day=None) | Q(first_day__lte=today), Q(last_day=None) | Q(last_day__gte=today))
    logo = SitePhoto.objects.filter(place="logo", is_shown=True).first()
    return {
        "name": restaurant.name, "logo": photo_url(logo) if logo else None, "now": now_on(screen, restaurant),
        "idle_seconds": restaurant.screen_idle_seconds, "adverts": [advert_dict(a) for a in adverts.select_related("clip").defer("clip__data")],
    }  # fmt: skip


def advert_dict(a):
    url = photo_url(a) if a.photo_id else f"/menu/clip/{a.clip_id}.{a.clip.kind}"
    return {"id": a.id, "kind": "picture" if a.photo_id else "video", "url": url, "text": a.text, "seconds": a.seconds}


@cache_control(public=True, max_age=31536000, immutable=True)
def play_clip(request, code, kind):
    """A video, in the pieces the browser asks for: some browsers play nothing else."""
    clip = Clip.objects.defer("data").filter(pk=code, kind=kind).first()
    if not clip:
        raise Http404
    wanted = re.fullmatch(r"bytes=(\d*)-(\d*)", request.headers.get("Range", ""))
    first, last = 0, clip.size - 1
    if wanted and any(wanted.groups()):
        start, end = wanted.groups()
        first, last = (int(start), min(int(end or last), last)) if start else (max(clip.size - int(end), 0), last)
        if first > last:
            return HttpResponse(status=416, headers={"Content-Range": f"bytes */{clip.size}"})
    data = Clip.objects.filter(pk=code).values_list(Func(F("data"), first + 1, last - first + 1, function="substr", output_field=BinaryField()), flat=True).get()
    response = HttpResponse(data, status=206 if wanted else 200, content_type=clip.get_kind_display())
    response["Accept-Ranges"] = "bytes"
    if wanted:
        response["Content-Range"] = f"bytes {first}-{last}/{clip.size}"
    return response


# ---------------------------------------------------------------- setting it up

EDITS = needs("manage_devices")


def screen_dict(screen, user):
    link = f"{settings.PUBLIC_URL}/screen/{screen.code}"
    secret = {"link": link, "qr": qr_code(link)} if user.can("manage_devices") else {}
    return {"id": screen.id, "name": screen.name, "is_on": screen.is_on, "seen_at": screen.seen_at, **secret}


@router.get("/customer-screens", auth=needs("take_payments", "manage_devices"))
def list_screens(request):
    return {"screens": [screen_dict(s, request.user) for s in CustomerScreen.objects.all()]}


class ScreenRulesIn(Schema):
    screen_idle_seconds: Annotated[int, Field(ge=10, le=3600)]
    screen_thanks_seconds: Annotated[int, Field(ge=3, le=60)]


def everything(request):
    adverts = Advert.objects.select_related("clip").defer("clip__data")
    return {
        **list_screens(request), "rules": read_settings(ScreenRulesIn),
        "adverts": [
            {**advert_dict(a), "screen_id": a.screen_id, "first_day": a.first_day, "last_day": a.last_day, "is_on": a.is_on} for a in adverts
        ],
    }  # fmt: skip


@router.get("/customer-screens/setup", auth=EDITS)
def read_setup(request):
    return everything(request)


@router.put("/customer-screens/rules", auth=EDITS)
def change_rules(request, data: ScreenRulesIn):
    save(request, data, "screens_changed")
    return everything(request)


class ScreenIn(Schema):
    name: Limited(60, 2)
    is_on: bool = True


@router.post("/customer-screens", auth=EDITS)
def add_screen(request, data: ScreenIn):
    if CustomerScreen.objects.count() >= MOST_SCREENS:
        raise Problem(409, "enough", f"There are {MOST_SCREENS} screens already. Remove one first.")
    screen = CustomerScreen.objects.create(**data.dict())
    record(request, "screens_changed", subject=screen, added=True)
    return everything(request)


@router.put("/customer-screens/{int:screen_id}", auth=EDITS)
@transaction.atomic
def change_screen(request, screen_id: int, data: ScreenIn):
    screen = get_object_or_404(CustomerScreen.objects.select_for_update(), pk=screen_id)
    screen.name, screen.is_on = data.name, data.is_on
    screen.save(update_fields=["name", "is_on"])
    record(request, "screens_changed", subject=screen, is_on=data.is_on)
    return everything(request)


@router.post("/customer-screens/{int:screen_id}/new-address", auth=EDITS)
def give_new_address(request, screen_id: int):
    """The old address stops at once: for when it got around."""
    screen = get_object_or_404(CustomerScreen, pk=screen_id)
    CustomerScreen.objects.filter(pk=screen_id).update(code=new_code(), shows={}, seen_at=None)
    record(request, "screens_changed", subject=screen, new_address=True)
    return everything(request)


@router.delete("/customer-screens/{int:screen_id}", auth=EDITS)
@transaction.atomic
def remove_screen(request, screen_id: int):
    screen = get_object_or_404(CustomerScreen.objects.select_for_update(), pk=screen_id)
    for advert in screen.adverts.all():
        drop(advert)
    record(request, "screens_changed", subject=screen, removed=True)
    screen.delete()
    return everything(request)


# ---------------------------------------------------------------- adverts


def refuse_too_many():
    if Advert.objects.count() >= MOST_ADVERTS:
        raise Problem(409, "enough", f"There are {MOST_ADVERTS} adverts already. Remove one first.")


@router.post("/adverts/picture", auth=EDITS)
@transaction.atomic
def add_picture(request):
    refuse_too_many()
    Advert.objects.create(photo=keep_photo(read_upload(request), size=(1920, 1920), square=False), position=Advert.objects.count())
    record(request, "adverts_changed", subject="Customer screens", added="A picture")
    return everything(request)


@router.post("/adverts/video", auth=EDITS)
@transaction.atomic
def add_video(request):
    refuse_too_many()
    raw = request.read(CLIP_LIMIT + 1)
    if len(raw) > CLIP_LIMIT:
        raise Problem(413, "too_big", "This video is over 25 MB. Make it shorter or smaller.")
    kind = Clip.Kind.MP4 if raw[4:8] == b"ftyp" else Clip.Kind.WEBM if raw[:4] == b"\x1a\x45\xdf\xa3" else None
    if not kind:
        raise Problem(422, "not_a_video", "This file is not a video we can show. Use MP4 or WebM.")
    clip, _ = Clip.objects.get_or_create(code=hashlib.sha256(raw).hexdigest(), defaults={"kind": kind, "size": len(raw), "data": raw})
    Advert.objects.create(clip=clip, position=Advert.objects.count())
    record(request, "adverts_changed", subject="Customer screens", added="A video")
    return everything(request)


class AdvertIn(Schema):
    text: Limited(120) = ""
    screen_id: int | None = None
    first_day: Day | None = None
    last_day: Day | None = None
    seconds: Annotated[int, Field(ge=3, le=120)] = 8
    is_on: bool = True


@router.put("/adverts/{int:advert_id}", auth=EDITS)
def change_advert(request, advert_id: int, data: AdvertIn):
    if data.first_day and data.last_day and data.last_day < data.first_day:
        raise Problem(422, "check_fields", "Check the marked fields.", {"last_day": "Before the first day."})
    if data.screen_id:
        get_object_or_404(CustomerScreen, pk=data.screen_id)
    if not Advert.objects.filter(pk=advert_id).update(**data.dict()):
        raise Http404
    record(request, "adverts_changed", subject="Customer screens", changed=data.text or f"Advert {advert_id}")
    return everything(request)


def drop(advert):
    photo, clip = advert.photo_id, advert.clip_id
    advert.delete()
    if photo:
        drop_unused_photo(photo)
    elif not Advert.objects.filter(clip=clip).exists():
        Clip.objects.filter(pk=clip).delete()


@router.delete("/adverts/{int:advert_id}", auth=EDITS)
@transaction.atomic
def remove_advert(request, advert_id: int):
    drop(get_object_or_404(Advert, pk=advert_id))
    record(request, "adverts_changed", subject="Customer screens", removed=True)
    return everything(request)


class SortIn(Schema):
    ids: list[int] = Field(max_length=MOST_ADVERTS)


@router.post("/adverts/sort", auth=EDITS)
@transaction.atomic
def sort_adverts(request, data: SortIn):
    for position, advert_id in enumerate(data.ids):
        Advert.objects.filter(pk=advert_id).update(position=position)
    return everything(request)
