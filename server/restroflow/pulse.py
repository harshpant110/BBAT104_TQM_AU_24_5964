"""Keeps every open screen up to date.

Each successful change notes which tables of the database it wrote to, under a number that only grows. Screens ask every second or so
what changed since the number they know, which costs almost nothing. With every answer they also got the tables it was read from,
so they load again only what the change can have touched.
"""

import re

from django.db import connection, transaction
from ninja import Router

from people.access import SignedIn

router = Router()
# A question that is sent like a change, because a basket does not fit in an address. And what a till shows its guest or a printer asks for: no other screen needs to know.
ONLY_ASKS = re.compile(
    r"^/api/(session/tab|site/quote|quick-orders/sum|orders/\d+/checkout/look|gift-cards/look|stock/entries/\d+/look|customer-screens/\d+/show|printers/\d+/next|print-helper/next|buzzer/ask|notes/read|mcp|me/messages(/\w+)?)$"
)
READ = re.compile(r'\b(?:FROM|JOIN)\s+"?(\w+)', re.IGNORECASE)
WRITTEN = re.compile(r'\b(?:INSERT\s+INTO|(?<!FOR )(?<!KEY )(?<!DO )UPDATE|DELETE\s+FROM|TRUNCATE)\s+"?(\w+)', re.IGNORECASE)
SILENT = {"django_session", "people_attempt"}  # no screen shows them
EVERYTHING = "*"


def current():
    with connection.cursor() as cursor:
        cursor.execute("SELECT coalesce(max(version), 0) FROM restaurant_moved")
        return cursor.fetchone()[0]


@transaction.atomic
def bump(tables=(EVERYTHING,)):
    """Call it when the change is saved. Without tables every screen loads again."""
    with connection.cursor() as cursor:
        # One at a time: otherwise a screen could see a higher number first and never hear of the lower one.
        cursor.execute("SELECT pg_advisory_xact_lock(8420175)")
        cursor.execute(
            "WITH step AS MATERIALIZED (SELECT nextval('pulse') AS n) INSERT INTO restaurant_moved (name, version) SELECT name, n FROM step, unnest(%s::text[]) AS name "
            "ON CONFLICT (name) DO UPDATE SET version = EXCLUDED.version",
            [sorted(tables)],
        )


def reach(tables):
    """Who somebody is and what they may do shows everywhere."""
    return {EVERYTHING} if any(name.startswith("people_") and name != "people_auditentry" for name in tables) else tables


class PulseMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if not request.path.startswith("/api/"):
            return self.get_response(request)
        asks, tables = request.method in ("GET", "HEAD", "OPTIONS"), set()

        def note(execute, sql, params, many, context):
            tables.update((READ if asks else WRITTEN).findall(sql))
            return execute(sql, params, many, context)

        with connection.execute_wrapper(note):
            response = self.get_response(request)
        tables -= SILENT
        if response.status_code >= 400:
            return response
        if asks:
            if request.user.is_authenticated:
                response["X-Reads"] = ",".join(sorted(tables))
        elif tables and not ONLY_ASKS.match(request.path):
            # The change is committed by now, so whoever sees the new number also sees the change.
            bump(reach(tables))
        return response


@router.get("/pulse", auth=SignedIn())
def read_pulse(request, since: int | None = None):
    with connection.cursor() as cursor:
        cursor.execute("SELECT name, version FROM restaurant_moved WHERE version > %s", [since or 0])
        moved = cursor.fetchall()
    return {"version": max([since or 0, *(version for _, version in moved)]), "changed": [name for name, _ in moved] if since is not None else []}
