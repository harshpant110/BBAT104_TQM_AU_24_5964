"""Keeps every open screen up to date.

Each successful change moves one number forward. Screens ask for that number every second or so,
which costs almost nothing, and reload what they show when it has moved.
"""

from django.db import connection
from ninja import Router

from people.access import SignedIn

router = Router()


class PulseMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        if request.method not in ("GET", "HEAD", "OPTIONS") and response.status_code < 400:
            # The change is committed by now, so whoever sees the new number also sees the change.
            with connection.cursor() as cursor:
                cursor.execute("SELECT nextval('pulse')")
        return response


@router.get("/pulse", auth=SignedIn())
def read_pulse(request):
    with connection.cursor() as cursor:
        cursor.execute("SELECT last_value FROM pulse")
        return {"version": cursor.fetchone()[0]}
