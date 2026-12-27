"""The second step at sign-in: six digits from an app on the phone, new every 30 seconds (RFC 6238)."""

import base64
import hmac
import re
import secrets
import time
from urllib.parse import quote

from django.db import transaction
from django.utils.crypto import constant_time_compare, salted_hmac

from restroflow.secret import locked, opened

from . import limits
from .access import Problem
from .audit import record
from .models import Staff

LOCK = "two-step"


LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"  # no 0/o or 1/l/i, because someone reads it out loud or from paper
RECOVERY = 10  # codes, and letters in each


def new_secret():
    return base64.b32encode(secrets.token_bytes(20)).decode()


def digits(secret, step):
    mac = hmac.digest(base64.b32decode(secret), step.to_bytes(8), "sha1")
    at = mac[-1] & 15
    return f"{(int.from_bytes(mac[at : at + 4]) & 0x7FFFFFFF) % 1_000_000:06}"


def step_of(secret, code, after=0):
    """The moment this code belongs to, one step early or late at most. Never one that was used before."""
    now = int(time.time()) // 30
    return next((step for step in (now, now - 1, now + 1) if step > after and constant_time_compare(digits(secret, step), code)), None)


def link(restaurant, person, secret):
    issuer = quote(restaurant)
    return f"otpauth://totp/{issuer}:{quote(person.username)}?secret={secret}&issuer={issuer}"


def require(request, person, code):
    """Call it outside any transaction: a wrong code must stay counted."""
    key = f"code:{person.id}"
    tries = limits.take((key, 5))
    if not tries:
        raise Problem(429, "too_many_tries", "Too many wrong codes. Wait 15 minutes, then try again.")
    code = re.sub(r"[\s-]", "", code).lower()
    if len(code) == RECOVERY and use_recovery(request, person, code):
        return limits.forget(key)
    secret = opened(LOCK, person.two_step)
    if secret is None:
        limits.give_back(tries)
        raise Problem(409, "two_step_lost", "Your code app no longer fits this server. Ask your Manager or the Owner to reset it.")
    step = step_of(secret, code, after=person.two_step_used)
    # The database settles it when the same code arrives twice at once.
    if not step or not Staff.objects.filter(pk=person.pk, two_step_used__lt=step).update(two_step_used=step):
        record(request, "wrong_code", subject=person)
        raise Problem(400, "wrong_code", "This code is not right. Wait for the next one and try again.", {"code": "Not right."})
    limits.forget(key)


def mark(code):
    return salted_hmac("people.recovery", code).hexdigest()


@transaction.atomic
def use_recovery(request, person, code):
    """A code from paper, for when the phone is gone. It works once."""
    now = Staff.objects.select_for_update().get(pk=person.pk)
    if mark(code) not in now.recovery:
        return False
    now.recovery = person.recovery = [one for one in now.recovery if one != mark(code)]
    now.save(update_fields=["recovery"])
    record(request, "recovery_code_used", subject=person, left=len(now.recovery))
    return True


def new_recovery(person):
    """New codes in place of all earlier ones. They are shown this once: only their marks are kept."""
    codes = ["".join(secrets.choice(LETTERS) for _ in range(RECOVERY)) for _ in range(RECOVERY)]
    person.recovery = [mark(code) for code in codes]
    person.save(update_fields=["recovery"])
    return [f"{code[:5]}-{code[5:]}" for code in codes]


def switch_on(person, secret, step):
    person.two_step, person.two_step_used = locked(LOCK, secret), step
    person.save(update_fields=["two_step", "two_step_used"])


def switch_off(person):
    person.two_step, person.recovery = "", []
    person.save(update_fields=["two_step", "recovery"])
