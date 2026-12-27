"""Keeps every open screen up to date.

Each successful change moves one number forward. Screens ask for that number every second or so,
which costs almost nothing, and reload what they show when it has moved.
"""

import re

from django.db import connection
from ninja import Router

from people.access import SignedIn

router = Router()
# A question that is sent like a change, because a basket does not fit in an address. And what a till shows its guest or a printer asks for: no other screen needs to know.
ONLY_ASKS = re.compile(
    r"^/api/(session/tab|site/quote|quick-orders/sum|orders/\d+/checkout/look|gift-cards/look|stock/entries/\d+/look|customer-screens/\d+/show|printers/\d+/next|print-helper/next|buzzer/ask|notes/read|mcp|me/messages(/\w+)?)$"
)


def current():
    with connection.cursor() as cursor:
        cursor.execute("SELECT last_value FROM pulse")
        return cursor.fetchone()[0]


def bump():
    with connection.cursor() as cursor:
        cursor.execute("SELECT nextval('pulse')")


class PulseMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        if request.method not in ("GET", "HEAD", "OPTIONS") and response.status_code < 400 and not ONLY_ASKS.match(request.path):
            # The change is committed by now, so whoever sees the new number also sees the change.
            bump()
        return response


@router.get("/pulse", auth=SignedIn())
def read_pulse(request):
    return {"version": current()}
