"""Phones of the staff: where they signed in, which are blocked, and messages on them."""

from typing import Annotated, Literal

from cryptography.hazmat.primitives.asymmetric import ec
from django.conf import settings
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field

from connections.messages import NotThere, parts
from money.alerts import alerts_for
from office.models import Note
from office.notes import note_down
from people import limits
from people.access import Problem, SignedIn, needs
from people.api import too_many_tries
from people.audit import record
from people.fields import Limited
from people.permissions import Role
from restaurant.models import Restaurant
from restaurant.qr import qr_code

from . import push
from .models import Phone

router = Router()
TEAM = needs("manage_team")

# ---------------------------------------------------------------- the list


def may_change(request, phone):
    """The Owner every phone, a Manager those of the people they look after and their own others. Nobody the one in their hand: they would lock themselves out."""
    user = request.user
    return phone.pk != request.session.get("phone") and (user.role == Role.OWNER or phone.person == user or user.looks_after(phone.person.role))


def phone_list(request):
    link = f"{settings.PUBLIC_URL}/staff/"
    return {
        "link": link,
        "qr": qr_code(link),
        "is_secure": link.startswith("https://"),
        "phones": [
            {
                "id": p.id, "name": p.name, "person": p.person.full_name, "role_name": p.person.get_role_display(), "seen_at": p.seen_at,
                "gets_messages": bool(p.endpoint), "waits": p.waits, "trouble": p.trouble, "told_at": p.told_at, "is_this": p.pk == request.session.get("phone"), "can_change": may_change(request, p),
                "blocked_at": p.blocked_at, "blocked_by": p.blocked_by and p.blocked_by.full_name,
            }
            for p in Phone.objects.select_related("person", "blocked_by")
        ],
    }  # fmt: skip


@router.get("/phones", auth=TEAM)
def read_phones(request):
    return phone_list(request)


@router.post("/phones/{int:phone_id}/{what}", auth=TEAM)
def change_phone(request, phone_id: int, what: Literal["block", "allow"]):
    """Whoever is signed in on a blocked one is signed out with its next question (see PhoneMiddleware)."""
    phone = get_object_or_404(Phone.objects.select_related("person"), pk=phone_id)
    if not may_change(request, phone):
        raise Problem(403, "not_your_team", "You cannot change this device.")
    block = what == "block"
    if Phone.objects.filter(pk=phone.pk, blocked_at__isnull=block).update(
        blocked_at=timezone.now() if block else None, blocked_by=request.user if block else None, endpoint=""
    ):
        record(request, "phone_blocked" if block else "phone_allowed", subject=phone.person, device=phone.name)
    return phone_list(request)


# ---------------------------------------------------------------- messages on the phone in somebody's hand


def this_phone(request):
    return get_object_or_404(Phone, pk=request.session.get("phone"))


class KeptIn(Schema):
    waits: Annotated[int, Field(ge=0, le=9999)]
    trouble: Limited(300) = ""


@router.post("/me/phone/kept", auth=SignedIn())
def tell_what_is_kept(request, data: KeptIn):
    """How much this device still has to send, and what was wrong with the last thing the server did not take."""
    Phone.objects.filter(pk=request.session.get("phone")).update(waits=data.waits, trouble=data.trouble, told_at=timezone.now())
    return {}


def has_messages(request):
    """A browser gets the messages of one person, also when several are signed in, each in a tab."""
    phone = this_phone(request)
    return bool(phone.endpoint) and phone.person_id == request.user.pk


def messages_state(request):
    return {"key": push.text(push.point(push.sender_key())), "is_on": has_messages(request), "is_mine": this_phone(request).person_id == request.user.pk}


@router.get("/me/messages", auth=SignedIn())
def read_messages(request):
    return messages_state(request)


class MessagesIn(Schema):
    """What the browser gives for it."""

    endpoint: Limited(1000)
    p256dh: Limited(100)
    auth: Limited(40)


@router.post("/me/messages", auth=SignedIn())
def start_messages(request, data: MessagesIn):
    try:
        parts(data.endpoint)
        ec.EllipticCurvePublicKey.from_encoded_point(push.CURVE, push.raw(data.p256dh))
        assert len(push.raw(data.auth)) == 16
    except (NotThere, ValueError, AssertionError):
        raise Problem(422, "check_fields", "This browser gave an address that we cannot use.") from None
    phone = this_phone(request)
    if phone.endpoint != data.endpoint or phone.person_id != request.user.pk:
        # What is on the screen now is no news. Only what comes next makes the phone ring.
        note_down(request.user, alerts_for(request.user), tickets=True)
        Note.objects.filter(person=request.user, is_sent=False).update(is_sent=True)
    Phone.objects.filter(endpoint=data.endpoint).exclude(pk=phone.pk).update(endpoint="")
    Phone.objects.filter(pk=phone.pk).update(**data.dict(), person=request.user, proof=request.user.get_session_auth_hash())
    return messages_state(request)


@router.post("/me/messages/off", auth=SignedIn())
def stop_messages(request):
    Phone.objects.filter(pk=this_phone(request).pk, person=request.user).update(endpoint="")
    return messages_state(request)


@router.post("/me/messages/test", auth=SignedIn())
def try_messages(request):
    phone, key = this_phone(request), f"phone-test:{request.user.pk}"
    if not has_messages(request):
        raise Problem(409, "messages_off", "Messages are off on this device.")
    if limits.too_many(key, 10):
        raise too_many_tries()
    limits.count(key)
    if not push.deliver([(phone, Restaurant.current().name, "This is a test. Messages arrive here.", "/me", "test")]):
        raise Problem(409, "not_sent", "The message did not get out. Try again in a minute.")
    return {}
