"""Who is this guest? A device cookie follows orders and bookings; a second cookie is a signed-in customer.

Neither has anything to do with the staff session, so a customer can never become staff, and both can be used on one computer.
"""

import hashlib
import re
import secrets
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from people import limits
from people.access import Problem
from people.audit import client_address

from .models import Device, SignIn

DEVICE_COOKIE, CUSTOMER_COOKIE = "rf_guest", "rf_customer"
STAY_SIGNED_IN, SHORT = timedelta(days=14), timedelta(hours=12)


def hashed(key):
    return hashlib.sha256(key.encode()).hexdigest()


class Guest:
    """The gate of every guest call. It lets everybody in, and tells the call whose device and account this is."""

    def __init__(self, signed_in=False):
        self.signed_in = signed_in

    def __call__(self, request):
        request.device = find(Device.objects, request.COOKIES.get(DEVICE_COOKIE))
        found = find(SignIn.objects.filter(until__gt=timezone.now()).select_related("customer"), request.COOKIES.get(CUSTOMER_COOKIE))
        request.sign_in, request.customer = found, found and found.customer
        if self.signed_in and not request.customer:
            raise Problem(401, "customer_signed_out", "Sign in to see this.")
        return True


def find(rows, key):
    return rows.filter(key_hash=hashed(key)).first() if key else None


def set_cookie(response, name, key, seconds):
    response.set_cookie(name, key, max_age=seconds, httponly=True, secure=settings.HTTPS, samesite="Lax")


def device_of(request, response):
    """This guest's device. The cookie is only set now, when there is something to remember."""
    if not request.device:
        key = secrets.token_urlsafe(32)
        request.device, request.new_device = Device.objects.create(key_hash=hashed(key)), key
        remember_device(request, response)
    return request.device


def remember_device(request, response):
    """Also called for refusals, which are sent as another response: otherwise every wrong code would come from a new phone."""
    if getattr(request, "new_device", None):
        set_cookie(response, DEVICE_COOKIE, request.new_device, 180 * 24 * 60 * 60)
    return response


def sign_in(request, response, customer, keep):
    key = secrets.token_urlsafe(32)
    lasts = STAY_SIGNED_IN if keep else SHORT
    SignIn.objects.filter(until__lt=timezone.now()).delete()
    request.sign_in = SignIn.objects.create(customer=customer, key_hash=hashed(key), until=timezone.now() + lasts)
    request.customer = customer
    # Without "keep me signed in" the cookie also ends when the browser closes.
    set_cookie(response, CUSTOMER_COOKIE, key, int(lasts.total_seconds()) if keep else None)


def sign_out(request, response):
    if request.sign_in:
        request.sign_in.delete()
    response.delete_cookie(CUSTOMER_COOKIE, samesite="Lax")


def tidy_phone(phone):
    """One way of writing a number. Ten digits are an Indian mobile number."""
    digits = re.sub(r"\D", "", phone)
    if not phone.startswith("+") and len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if not phone.startswith("+") and len(digits) == 10:
        digits = "91" + digits
    return f"+{digits}" if digits else ""


def slow_down(request, what, limit, minutes=15):
    """Counts something a guest does. Too much of it from one address has to wait."""
    key = f"guest:{what}:{client_address(request)}"
    if limits.too_many(key, limit, timedelta(minutes=minutes)):
        raise Problem(429, "slow_down", "That is a lot at once. Please wait a few minutes.")
    limits.count(key)
