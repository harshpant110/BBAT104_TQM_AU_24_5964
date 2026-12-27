"""Knows on which phone, tablet or computer somebody of the staff signed in, and keeps blocked ones out."""

import re
import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import logout
from django.http import JsonResponse
from django.utils import timezone

from people.shared import hashed

from .models import Phone

COOKIE = "rf_phone"
BLOCKED = "This device is blocked. Ask a Manager to allow it again."
DEVICES = [
    (re.compile("iPhone"), "iPhone"), (re.compile("iPad"), "iPad"), (re.compile("Android.*Mobile"), "Android phone"), (re.compile("Android"), "Android tablet"),
    (re.compile("Windows"), "Windows computer"), (re.compile("Macintosh"), "Mac"), (re.compile("Linux|CrOS"), "Computer"),
]  # fmt: skip
BROWSERS = [
    (re.compile("Edg"), "Edge"), (re.compile("OPR/"), "Opera"), (re.compile("SamsungBrowser"), "Samsung Internet"), (re.compile("Firefox|FxiOS"), "Firefox"),
    (re.compile("Chrome|CriOS"), "Chrome"), (re.compile("Safari"), "Safari"),
]  # fmt: skip


def describe(agent):
    """“Android phone, Chrome”, so that people can tell their devices apart."""
    device, browser = (next((name for part, name in known if part.search(agent)), "") for known in (DEVICES, BROWSERS))
    return ", ".join(filter(None, [device or "Device", browser]))


def by_cookie(request):
    key = request.COOKIES.get(COOKIE)
    return Phone.objects.filter(key_hash=hashed(key)).first() if key else None


class PhoneMiddleware:
    """Whoever signs in leaves a cookie on the device, so that a lost one can be blocked. Guests never get it."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        path, now, phone = request.path, timezone.now(), None
        if not path.startswith("/api/"):
            return self.get_response(request)
        request.is_blocked, who = False, request.user.pk
        if request.user.is_authenticated:
            phone = Phone.objects.filter(pk=request.session.get("phone")).first()
            if phone and phone.blocked_at:
                request.is_blocked = True
                logout(request)
            elif phone and now - phone.seen_at > timedelta(minutes=1):
                Phone.objects.filter(pk=phone.pk).update(seen_at=now)
        if not request.user.is_authenticated and path.startswith(("/api/session", "/api/sign-in")):
            known = by_cookie(request)
            request.is_blocked |= bool(known and known.blocked_at)
            if request.is_blocked and path != "/api/session":
                return JsonResponse({"code": "phone_blocked", "message": BLOCKED, "fields": {}}, status=403)
        response = self.get_response(request)
        if phone and response.status_code < 400 and path == "/api/sign-out":
            # By hand, somebody is done here. A session that ends by itself changes nothing, or a phone in a pocket would fall silent.
            Phone.objects.filter(pk=phone.pk, person=who).update(endpoint="")  # another tab may have somebody else, who goes on
        elif phone and response.status_code < 400 and path == "/api/me/password":
            Phone.objects.filter(pk=phone.pk, person=who).update(proof=request.user.get_session_auth_hash())
        elif (
            request.user.is_authenticated
            and (phone is None or "phone" not in request.session)
            and path.startswith(("/api/session", "/api/sign-in", "/api/setup"))
        ):
            self.remember(request, response, now)
        return response

    def remember(self, request, response, now):
        phone, key = by_cookie(request), request.COOKIES.get(COOKIE)
        if not phone:
            key = secrets.token_urlsafe(32)
            phone = Phone(key_hash=hashed(key))
        if phone.person_id != request.user.pk:
            phone.endpoint = ""  # what is meant for one person never goes to the next
        phone.name, phone.person, phone.seen_at = describe(request.headers.get("User-Agent", "")), request.user, now
        phone.save()
        request.session["phone"] = phone.pk
        response.set_cookie(COOKIE, key, max_age=400 * 24 * 60 * 60, httponly=True, secure=settings.HTTPS, samesite="Strict", path="/api/")


def forget_phones():
    """Those nobody used for half a year. Blocked ones stay, or their cookie would open the door again."""
    Phone.objects.filter(seen_at__lt=timezone.now() - timedelta(days=183), blocked_at=None).delete()
    return 0
