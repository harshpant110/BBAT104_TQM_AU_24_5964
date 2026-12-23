"""Where the Owner lets other systems in, and tells them things."""

import secrets
from datetime import timedelta
from typing import Literal

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field

from guests.visitors import hashed
from people.access import Problem, needs
from people.audit import record
from people.fields import Day, Limited
from restroflow.secret import locked

from . import messages
from .keys import RIGHTS
from .messages import EVENTS, collect, deliver, new_secret
from .models import Address, Key, Message, Platform

router = Router()
OWNER = needs("edit_restaurant")
MOST = 20
Short = Limited(40, 2)


def everything(**more):
    return {
        "address": settings.PUBLIC_URL,
        "rights": [{"value": code, "name": name} for code, name in RIGHTS.items()],
        "events": [{"value": code, "name": name} for code, name in EVENTS.items()],
        "keys": [
            {
                "id": k.id, "name": k.name, "rights": k.rights, "ending": k.ending, "ends_on": k.ends_on, "is_on": k.is_on, "used_at": k.used_at,
                "has_ended": k.ends_on < timezone.localdate(), "made_by": k.made_by.full_name,
            }
            for k in Key.objects.select_related("made_by")
        ],
        "addresses": [
            {
                "id": a.id, "name": a.name, "url": a.url, "events": a.events, "is_on": a.is_on,
                "messages": [
                    {
                        "id": m.id, "event": EVENTS.get(m.event, "Test"), "subject": m.subject, "at": m.made_at, "tries": m.tries, "answer": m.answer,
                        "arrived_at": m.arrived_at, "next_at": m.next_at,
                    }
                    for m in a.messages.exclude(body="")[:30]
                ],
            }
            for a in Address.objects.all()
        ],
        "platforms": [
            {"id": p.id, "name": p.name, "pays_gst": p.pays_gst, "is_on": p.is_on, "link": f"{settings.PUBLIC_URL}/api/orders-from/{p.code}"}
            for p in Platform.objects.all()
        ],
        **more,
    }  # fmt: skip


@router.get("/connections", auth=OWNER)
def list_connections(request):
    return everything()


def not_too_many(rows):
    if rows.count() >= MOST:
        raise Problem(409, "too_many", f"There can be {MOST} at most. Remove one that is no longer used.")


# ---------------------------------------------------------------- keys


class KeyIn(Schema):
    name: Short
    rights: list[Literal[*RIGHTS]] = Field(min_length=1, max_length=len(RIGHTS))
    ends_on: Day
    is_on: bool = True


def new_key(key):
    """The key itself is shown once. We keep only enough to recognise it."""
    secret = f"rf_{secrets.token_urlsafe(32)}"
    key.secret_hash, key.ending = hashed(secret), secret[-4:]
    return secret


def fill_key(key, data):
    today = timezone.localdate()
    if key.ends_on != data.ends_on and not today <= data.ends_on <= today + timedelta(days=731):
        raise Problem(422, "check_fields", "Check the marked fields.", {"ends_on": "Choose a day from today to two years from now."})
    key.name, key.rights, key.ends_on, key.is_on = data.name, [r for r in RIGHTS if r in data.rights], data.ends_on, data.is_on
    return key


def said(key):
    return {"rights": ", ".join(RIGHTS[r] for r in key.rights), "until": str(key.ends_on), "is_on": key.is_on}


@router.post("/connections/keys", auth=OWNER)
@transaction.atomic
def add_key(request, data: KeyIn):
    not_too_many(Key.objects)
    key = fill_key(Key(made_by=request.user), data)
    secret = new_key(key)
    key.save()
    record(request, "key_added", subject=key, **said(key))
    return everything(secret=secret)


@router.put("/connections/keys/{int:key_id}", auth=OWNER)
@transaction.atomic
def change_key(request, key_id: int, data: KeyIn):
    key = fill_key(get_object_or_404(Key.objects.select_for_update(), pk=key_id), data)
    key.save()
    record(request, "key_changed", subject=key, **said(key))
    return everything()


@router.post("/connections/keys/{int:key_id}/new", auth=OWNER)
@transaction.atomic
def replace_key(request, key_id: int):
    """The old one stops at once."""
    key = get_object_or_404(Key.objects.select_for_update(), pk=key_id)
    secret = new_key(key)
    key.save()
    record(request, "key_changed", subject=key, replaced=True)
    return everything(secret=secret)


@router.delete("/connections/keys/{int:key_id}", auth=OWNER)
@transaction.atomic
def remove_key(request, key_id: int):
    key = get_object_or_404(Key, pk=key_id)
    record(request, "key_removed", subject=key)
    key.delete()
    return everything()


# ---------------------------------------------------------------- messages to other systems


class AddressIn(Schema):
    name: Short
    url: Limited(300)
    events: list[Literal[*EVENTS]] = Field(min_length=1, max_length=len(EVENTS))
    is_on: bool = True


def fill_address(address, data):
    try:
        host, port, _ = messages.parts(data.url)
        messages.number_of(host, port)
    except messages.NotFound:
        pass  # the test message says so
    except messages.NotThere as problem:
        raise Problem(422, "check_fields", "Check the marked fields.", {"url": str(problem)}) from None
    if address.pk and address.is_on:
        collect(address)  # what happened until now still goes by what was chosen until now
    address.name, address.url, address.events, address.is_on = data.name, data.url, [e for e in EVENTS if e in data.events], data.is_on
    return address


def keep_address(request, address, action):
    address.save()
    collect(address, quiet=True)
    host = messages.parts(address.url)[0]
    record(request, action, subject=address, to=host, events=", ".join(EVENTS[e] for e in address.events), is_on=address.is_on)


@router.post("/connections/addresses", auth=OWNER)
@transaction.atomic
def add_address(request, data: AddressIn):
    not_too_many(Address.objects)
    secret = new_secret()
    address = fill_address(Address(secret=locked("message secret", secret)), data)
    keep_address(request, address, "message_address_added")
    return everything(secret=secret)


@router.put("/connections/addresses/{int:address_id}", auth=OWNER)
@transaction.atomic
def change_address(request, address_id: int, data: AddressIn):
    address = fill_address(get_object_or_404(Address.objects.select_for_update(), pk=address_id), data)
    keep_address(request, address, "message_address_changed")
    return everything()


@router.post("/connections/addresses/{int:address_id}/new", auth=OWNER)
@transaction.atomic
def replace_address_secret(request, address_id: int):
    address, secret = get_object_or_404(Address.objects.select_for_update(), pk=address_id), new_secret()
    address.secret = locked("message secret", secret)
    address.save(update_fields=["secret"])
    record(request, "message_address_changed", subject=address, new_secret=True)
    return everything(secret=secret)


@router.delete("/connections/addresses/{int:address_id}", auth=OWNER)
@transaction.atomic
def remove_address(request, address_id: int):
    address = get_object_or_404(Address, pk=address_id)
    record(request, "message_address_removed", subject=address)
    address.delete()
    return everything()


@router.post("/connections/addresses/{int:address_id}/test", auth=OWNER)
def try_address(request, address_id: int):
    message = Message(address=get_object_or_404(Address, pk=address_id), event="test")
    message.body = messages.written(message.uid, "test")
    message.save()
    deliver(message)
    return everything()


@router.post("/connections/messages/{int:message_id}/again", auth=OWNER)
def send_again(request, message_id: int):
    message = get_object_or_404(Message.objects.exclude(body="").select_related("address"), pk=message_id)
    deliver(message)
    return everything()


# ---------------------------------------------------------------- delivery apps


class PlatformIn(Schema):
    name: Short
    pays_gst: bool = True
    is_on: bool = True


def keep_platform(request, platform, data, action):
    if Platform.objects.filter(name__iexact=data.name).exclude(pk=platform.pk).exists():
        raise Problem(422, "check_fields", "Check the marked fields.", {"name": "This name is taken."})
    platform.name, platform.pays_gst, platform.is_on = data.name, data.pays_gst, data.is_on
    platform.save()
    record(request, action, subject=platform, pays_gst=platform.pays_gst, is_on=platform.is_on)


@router.post("/connections/platforms", auth=OWNER)
@transaction.atomic
def add_platform(request, data: PlatformIn):
    not_too_many(Platform.objects)
    secret = new_secret()
    keep_platform(request, Platform(secret=locked("message secret", secret)), data, "delivery_app_added")
    return everything(secret=secret)


@router.put("/connections/platforms/{int:platform_id}", auth=OWNER)
@transaction.atomic
def change_platform(request, platform_id: int, data: PlatformIn):
    keep_platform(request, get_object_or_404(Platform.objects.select_for_update(), pk=platform_id), data, "delivery_app_changed")
    return everything()


@router.post("/connections/platforms/{int:platform_id}/new", auth=OWNER)
@transaction.atomic
def replace_platform_secret(request, platform_id: int):
    platform, secret = get_object_or_404(Platform.objects.select_for_update(), pk=platform_id), new_secret()
    platform.secret = locked("message secret", secret)
    platform.save(update_fields=["secret"])
    record(request, "delivery_app_changed", subject=platform, new_secret=True)
    return everything(secret=secret)


@router.delete("/connections/platforms/{int:platform_id}", auth=OWNER)
@transaction.atomic
def remove_platform(request, platform_id: int):
    platform = get_object_or_404(Platform, pk=platform_id)
    record(request, "delivery_app_removed", subject=platform)
    platform.delete()
    return everything()
