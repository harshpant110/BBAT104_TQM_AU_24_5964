"""Other ways in: a code app as a second step, and a PIN on a device that several people share."""

import secrets
from datetime import timedelta
from typing import Annotated

from django.conf import settings
from django.contrib.auth import logout
from django.contrib.auth.hashers import check_password, make_password
from django.db import transaction
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import StringConstraints

from restaurant.models import Restaurant
from restaurant.qr import qr_code
from restroflow.secret import locked, opened

from . import limits, twostep
from .access import Problem, SignedIn, needs
from .api import describe, member_to_change, session_state, sign_in_as, too_many_tries
from .audit import record
from .fields import Limited, Password
from .models import SharedDevice
from .permissions import Role
from .shared import COOKIE, hashed, this_device, with_pin

router = Router()
Code = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[0-9]{6}$")]
Pin = Annotated[str, StringConstraints(pattern=r"^[0-9]{4,8}$")]


def check_own_password(request, password):
    tries = limits.take((f"password:{request.user.id}", 5))
    if not tries:
        raise too_many_tries()
    if not request.user.check_password(password):
        raise Problem(400, "wrong_password", "Your password is not right.", {"password": "Not right."})
    limits.give_back(tries)


# ---------------------------------------------------------------- the second step


class ProofIn(Schema):
    password: Password


@router.post("/me/two-step/start", auth=SignedIn())
def start_two_step(request, data: ProofIn):
    """Shows a new secret. Nothing changes until a code proves that the app has it."""
    check_own_password(request, data.password)
    if request.user.two_step:
        raise Problem(409, "already_on", "A code app is already set up.")
    secret = twostep.new_secret()
    request.session["two_step"] = locked(twostep.LOCK, secret)
    link = twostep.link(Restaurant.current().name, request.user, secret)
    return {"secret": " ".join(secret[i : i + 4] for i in range(0, len(secret), 4)), "link": link, "qr": qr_code(link)}


class CodeIn(Schema):
    code: Code


@router.post("/me/two-step", auth=SignedIn())
def finish_two_step(request, data: CodeIn):
    secret = opened(twostep.LOCK, request.session.get("two_step", ""))
    if not secret or request.user.two_step:
        raise Problem(409, "start_again", "Start again, please.")
    step = twostep.step_of(secret, data.code)
    if not step:
        raise Problem(400, "wrong_code", "This code is not right. Is the clock of your phone right?", {"code": "Not right."})
    with transaction.atomic():
        twostep.switch_on(request.user, secret, step)
        codes = twostep.new_recovery(request.user)
        record(request, "two_step_on")
    del request.session["two_step"]
    return {**session_state(request), "recovery_codes": codes}


class StopIn(ProofIn):
    code: Limited(20, 6)  # from the app, or one from paper


@router.post("/me/two-step/off", auth=SignedIn())
def stop_two_step(request, data: StopIn):
    if request.user.two_step:
        check_own_password(request, data.password)
        twostep.require(request, request.user, data.code)
        with transaction.atomic():
            twostep.switch_off(request.user)
            record(request, "two_step_off")
    return session_state(request)


@router.post("/team/{int:member_id}/two-step/reset", auth=needs("manage_team"))
@transaction.atomic
def reset_two_step(request, member_id: int):
    """For somebody whose phone is lost."""
    person = member_to_change(request, member_id)
    if person.two_step:
        twostep.switch_off(person)
        record(request, "two_step_reset", subject=person)
    return describe(person, request.user)


# ---------------------------------------------------------------- the PIN


class PinIn(ProofIn):
    pin: Pin


@router.post("/me/pin", auth=SignedIn())
def change_pin(request, data: PinIn):
    check_own_password(request, data.password)
    if len(set(data.pin)) == 1 or data.pin in "0123456789876543210":
        raise Problem(422, "weak_pin", "Choose a PIN that is harder to guess.", {"pin": "Too easy to guess."})
    request.user.pin, request.user.pin_wrong, request.user.pin_locked_until = make_password(data.pin), 0, None
    request.user.save(update_fields=["pin", "pin_wrong", "pin_locked_until"])
    record(request, "pin_changed")
    return {"saved": True}


# ---------------------------------------------------------------- shared devices

FREE_TRIES = 5


class PinSignInIn(Schema):
    person_id: int
    pin: Pin


@router.post("/sign-in/pin", auth=None)
def sign_in_with_pin(request, data: PinSignInIn):
    device = this_device(request)
    if not device:
        raise Problem(403, "not_shared", "This device is not set up for a PIN. Sign in with your password.")
    now = timezone.now()
    with transaction.atomic():  # a wrong try is saved before anything is refused
        person = with_pin().select_for_update().filter(pk=data.person_id).first()
        if not person:
            raise Problem(400, "wrong_pin", "That PIN is not right.", {"pin": "Not right."})
        waits = person.pin_locked_until and person.pin_locked_until > now
        right = not waits and check_password(data.pin, person.pin)
        if right:
            person.pin_wrong, person.pin_locked_until = 0, None
        elif not waits:
            person.pin_wrong += 1
            if person.pin_wrong >= FREE_TRIES:  # 1 minute, then 2, 4, 8 and so on, up to 17 hours
                person.pin_locked_until = now + timedelta(minutes=2 ** min(person.pin_wrong - FREE_TRIES, 10))
        person.save(update_fields=["pin_wrong", "pin_locked_until"])
    if waits or not right:
        if not waits:
            record(request, "wrong_pin", subject=person, device=device.name)
        if person.pin_locked_until:
            minutes = max(1, -(-(person.pin_locked_until - now).total_seconds() // 60))
            raise Problem(429, "pin_locked", f"Too many wrong PINs. Wait {minutes:.0f} {'minute' if minutes == 1 else 'minutes'}, or use your password.")
        raise Problem(400, "wrong_pin", "That PIN is not right.", {"pin": "Not right."})
    SharedDevice.objects.filter(pk=device.pk).update(used_at=now)
    sign_in_as(request, person)
    request.session["device"] = device.pk
    record(request, "signed_in", actor=person, with_pin=True, device=device.name)
    return session_state(request)


def device_list(request):
    here = this_device(request)
    return {
        "devices": [
            {"id": one.id, "name": one.name, "by": one.made_by.full_name, "at": one.made_at, "used_at": one.used_at, "is_this": one == here}
            for one in SharedDevice.objects.select_related("made_by")
        ]
    }


@router.get("/shared-devices", auth=needs("manage_team"))
def read_devices(request):
    return device_list(request)


class DeviceIn(Schema):
    name: Limited(60, 2)


@router.post("/shared-devices", auth=needs("manage_team"))
def share_this_device(request, response: HttpResponse, data: DeviceIn):
    if this_device(request):
        raise Problem(409, "already_shared", "This device is on the list already.")
    key = secrets.token_urlsafe(32)
    device = SharedDevice.objects.create(name=data.name, key_hash=hashed(key), made_by=request.user)
    record(request, "device_shared", subject=device.name)
    response.set_cookie(COOKIE, key, max_age=400 * 24 * 60 * 60, httponly=True, secure=settings.HTTPS, samesite="Strict")
    request.COOKIES[COOKIE] = key
    return device_list(request)


@router.post("/shared-devices/{int:device_id}/stop", auth=needs("manage_team"))
def stop_device(request, device_id: int):
    """Also ends what was opened there with a PIN (see SessionLimitMiddleware)."""
    device = get_object_or_404(SharedDevice, pk=device_id)
    device.delete()
    record(request, "device_stopped", subject=device.name)
    return device_list(request)


# ---------------------------------------------------------------- leaving


class LeaveIn(Schema):
    password: Password


@router.post("/me/delete", auth=SignedIn())
@transaction.atomic
def delete_my_account(request, data: LeaveIn):
    """Forgets who somebody was. Their orders and bills stay, under "Deleted user"; the audit log keeps the name they had."""
    check_own_password(request, data.password)
    person = request.user
    if person.role == Role.OWNER:
        raise Problem(409, "only_owner", "You are the only Owner, so this account stays.")
    record(request, "account_deleted")
    person.notes.all().delete()
    person.phones.all().delete()
    person.username, person.full_name = f"deleted-{person.pk}", "Deleted user"
    person.phone = person.email = person.pin = person.two_step = ""
    person.recovery, person.home, person.is_active = [], {}, False
    person.set_unusable_password()  # ends their open sessions
    person.save()
    logout(request)
    return session_state(request)
