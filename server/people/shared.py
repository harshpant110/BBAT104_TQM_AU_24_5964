"""Devices in the restaurant that several people use. They are known by a cookie, and only there people sign in with a PIN."""

import hashlib

from .models import SharedDevice, Staff

COOKIE = "rf_shared"


def hashed(key):
    return hashlib.sha256(key.encode()).hexdigest()


def this_device(request):
    key = request.COOKIES.get(COOKIE)
    return SharedDevice.objects.filter(key_hash=hashed(key)).first() if key else None


def with_pin():
    """Never the Owner, whose account opens everything, nor anyone who asked for a second step."""
    return Staff.objects.filter(is_active=True, must_change_password=False, two_step="").exclude(pin="").exclude(role="owner")


def door(request):
    """What the sign-in page of a shared device shows. Anywhere else nobody learns who works here."""
    device = this_device(request)
    return device and {"name": device.name, "people": [{"id": p.id, "name": p.full_name, "role_name": p.get_role_display()} for p in with_pin()]}
