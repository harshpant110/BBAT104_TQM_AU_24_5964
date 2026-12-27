"""Buzzers on the tables. The kitchen calls one from a ready ticket. Pressing it ends the call, and so does anybody who works here.

There are two kinds. One asks the server itself every few seconds: a small device, or an old phone with the page of the buzzer open.
The other hangs on a base station, which gets a signed message for each call.
"""

import hashlib
import hmac
import http.client
import ipaddress
import json
import re
import time
from datetime import timedelta
from typing import Literal

from django.conf import settings
from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema

from people.access import Problem, needs
from people.audit import record
from people.fields import Limited
from restaurant.qr import qr_code
from service.models import OrderLine, Table, Ticket, new_code

from .models import Buzzer

router = Router()
SETS_UP, COOKS, STAFF = needs("manage_devices"), needs("work_kitchen", "manage_orders"), needs("work_kitchen", "manage_orders", "take_orders")
RINGS, TEST = timedelta(minutes=10), timedelta(seconds=10)
SAME_CALL, LOST = timedelta(seconds=20), timedelta(seconds=45)
ASK_AGAIN = 3  # seconds
PORTS = [80, *range(8080, 8090)]  # where a base station listens


def name_of_table(buzzer):
    return buzzer.table.name if buzzer.table_id else ""


def is_ringing(buzzer):
    """Until its time is over, the food is served, or the order ended."""
    if not buzzer.ring_until or buzzer.ring_until <= timezone.now():
        return False
    return not buzzer.ticket_id or (buzzer.ticket.order.status == "open" and buzzer.ticket.lines.filter(status=OrderLine.Status.READY).exists())


def is_lost(buzzer):
    """A device that asks by itself is heard of all the time. A base station shows only at the next call whether it is there."""
    return buzzer.way == Buzzer.Way.ASKS and (not buzzer.seen_at or buzzer.seen_at < timezone.now() - LOST)


def state(buzzer):
    return "ringing" if is_ringing(buzzer) else "lost" if is_lost(buzzer) else "ready"


def on_tables():
    """For the kitchen: which tables can be called."""
    return [
        {"id": b.id, "table_id": b.table_id, "number": b.number, "state": state(b), "ticket_id": b.ticket_id if is_ringing(b) else None}
        for b in Buzzer.objects.filter(is_on=True, table__is_active=True).select_related("ticket__order")
    ]


# ---------------------------------------------------------------- calling


ADDRESS = re.compile(r"(?:http://)?([\d.]+)(?::(\d+))?(/[\w./~-]*)?", re.ASCII)


def tell_station(buzzer, ring):
    """The base station gets a message that only this server can have signed. Returns whether it answered."""
    now = str(int(time.time()))
    body = json.dumps(
        {
            "buzzer": buzzer.id,
            "table": name_of_table(buzzer),
            "ring": ring,
            "call": buzzer.calls,
            "seconds": max(0, round((buzzer.ring_until - timezone.now()).total_seconds())) if ring else 0,
        }
    )
    signature = hmac.new(buzzer.code.encode(), f"{now}.{body}".encode(), hashlib.sha256).hexdigest()
    place, _, path = buzzer.address.partition("/")
    host, port = place.split(":")
    line = http.client.HTTPConnection(host, int(port), timeout=3)
    try:
        line.request("POST", f"/{path or 'ring'}", body, {"Content-Type": "application/json", "X-Time": now, "X-Signature": signature})
        return 200 <= line.getresponse().status < 300
    except (OSError, http.client.HTTPException):
        return False
    finally:
        line.close()


def ring(buzzer, long, ticket=None):
    buzzer.called_at, buzzer.ticket, buzzer.calls = timezone.now(), ticket, buzzer.calls + 1
    buzzer.ring_until = buzzer.called_at + long
    if is_lost(buzzer) or (buzzer.way == Buzzer.Way.STATION and not tell_station(buzzer, True)):
        raise Problem(
            409,
            "buzzer_lost",
            f"The buzzer of table {buzzer.table.name} does not answer. Call the guests yourself." if buzzer.table_id else "The buzzer does not answer.",
        )
    if buzzer.way == Buzzer.Way.STATION:
        buzzer.seen_at = buzzer.called_at
    buzzer.save(update_fields=["called_at", "ticket", "calls", "ring_until", "seen_at"])


@router.post("/kitchen/tickets/{int:ticket_id}/call", auth=COOKS)
@transaction.atomic
def call_table(request, ticket_id: int):
    ticket = get_object_or_404(Ticket.objects.select_related("order"), pk=ticket_id)
    if ticket.order.status != "open" or not ticket.lines.filter(status=OrderLine.Status.READY).exists():
        raise Problem(409, "nothing_ready", "Nothing of this ticket is waiting to be picked up.")
    buzzer = Buzzer.objects.select_for_update(of=("self",)).select_related("table").filter(table=ticket.order.table_id, is_on=True).first()
    if not buzzer:
        raise Problem(409, "no_buzzer", "This table has no buzzer. Call the guests yourself.")
    if not (buzzer.ticket_id == ticket.id and buzzer.called_at > timezone.now() - SAME_CALL and is_ringing(buzzer)):
        ring(buzzer, RINGS, ticket)
    return {"buzzers": on_tables()}


def stop(buzzer):
    if is_ringing(buzzer) and buzzer.way == Buzzer.Way.STATION:
        tell_station(buzzer, False)
    buzzer.ring_until = None
    buzzer.save(update_fields=["ring_until"])


@router.post("/buzzers/{int:buzzer_id}/stop", auth=STAFF)
@transaction.atomic
def stop_call(request, buzzer_id: int):
    stop(get_object_or_404(Buzzer.objects.select_for_update(of=("self",)).select_related("table", "ticket__order"), pk=buzzer_id))
    return {"buzzers": on_tables()}


# ---------------------------------------------------------------- what a buzzer or its page asks


def by_code(request, lock=False):
    rows = Buzzer.objects.select_for_update(of=("self",)) if lock else Buzzer.objects
    buzzer = rows.select_related("table", "ticket__order").filter(code=request.headers.get("X-Buzzer", ""), is_on=True).first()
    if not buzzer:
        raise Problem(403, "not_allowed", "This buzzer is switched off or has a new code.")
    return buzzer


def told(buzzer):
    rings = is_ringing(buzzer)
    return {
        "table": name_of_table(buzzer), "ring": rings, "call": buzzer.calls, "ask_again": ASK_AGAIN,
        "seconds": max(0, round((buzzer.ring_until - timezone.now()).total_seconds())) if rings else 0,
    }  # fmt: skip


@router.post("/buzzer/ask", auth=None)
def ask(request):
    buzzer, now = by_code(request), timezone.now()
    if not buzzer.seen_at or buzzer.seen_at < now - timedelta(seconds=10):
        Buzzer.objects.filter(pk=buzzer.pk).update(seen_at=now)
    return told(buzzer)


@router.post("/buzzer/pressed", auth=None)
@transaction.atomic
def pressed(request):
    buzzer = by_code(request, lock=True)
    stop(buzzer)
    return told(buzzer)


# ---------------------------------------------------------------- setting up


def check_address(address):
    """Only inside the building, like the printers."""
    parts = ADDRESS.fullmatch(address)
    try:
        ip = ipaddress.IPv4Address(parts and parts[1])
    except ValueError:
        return "", "Give the address in numbers, such as http://192.168.1.60/page."
    if not ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_unspecified:
        return "", "This is not an address inside your own network."
    if parts[2] and int(parts[2]) not in PORTS:
        return "", "The number after the colon is 80, or from 8080 to 8089."
    return f"{ip}:{parts[2] or 80}{parts[3] or '/ring'}", ""


def everything():
    buzzers = Buzzer.objects.select_related("table", "ticket__order")
    links = {b.id: f"{settings.PUBLIC_URL}/buzzer/{b.code}" for b in buzzers}
    return {
        "buzzers": [
            {
                "id": b.id, "table_id": b.table_id, "table": name_of_table(b), "name": b.name, "number": b.number, "way": b.way, "address": b.address, "code": b.code, "is_on": b.is_on, "state": state(b),
                "seen_at": b.seen_at, "link": links[b.id], "qr": qr_code(links[b.id]),
            }
            for b in buzzers
        ],
        "tables": [{"id": t.id, "name": " · ".join(filter(None, (t.section, t.name)))} for t in Table.objects.filter(is_active=True)],
    }  # fmt: skip


class BuzzerIn(Schema):
    table_id: int | None = None  # chosen later
    name: Limited(60, 1)
    number: Limited(20) = ""
    way: Literal["asks", "station"]
    address: Limited(130) = ""
    secret: Limited(32) = ""  # a base station may have its own; messages to it are signed with it
    is_on: bool = True


def keep(request, buzzer, data):
    address, wrong = check_address(data.address) if data.way == "station" else ("", "")
    if wrong:
        raise Problem(422, "check_fields", "Check the marked fields.", {"address": wrong})
    if data.secret and len(data.secret) < 8:
        raise Problem(422, "check_fields", "Check the marked fields.", {"secret": "Write at least 8 characters."})
    buzzer.table = data.table_id and get_object_or_404(Table, pk=data.table_id, is_active=True)
    buzzer.way, buzzer.address, buzzer.is_on, buzzer.ring_until = data.way, address, data.is_on, None
    buzzer.name, buzzer.number, buzzer.code = data.name, data.number, data.secret or buzzer.code
    try:
        with transaction.atomic():
            buzzer.save()
    except IntegrityError as error:
        wrong = {"secret": "Choose another secret."} if "code" in str(error) else {"table_id": "This table has a buzzer already."}
        raise Problem(422, "check_fields", "Check the marked fields.", wrong) from None
    record(request, "buzzers_changed", subject=buzzer, way=buzzer.get_way_display(), is_on=buzzer.is_on)
    return everything()


@router.get("/buzzers", auth=SETS_UP)
def list_buzzers(request):
    return everything()


@router.post("/buzzers", auth=SETS_UP)
@transaction.atomic
def add_buzzer(request, data: BuzzerIn):
    return keep(request, Buzzer(), data)


@router.put("/buzzers/{int:buzzer_id}", auth=SETS_UP)
@transaction.atomic
def change_buzzer(request, buzzer_id: int, data: BuzzerIn):
    return keep(request, get_object_or_404(Buzzer.objects.select_for_update(), pk=buzzer_id), data)


@router.post("/buzzers/{int:buzzer_id}/new-code", auth=SETS_UP)
@transaction.atomic
def give_new_code(request, buzzer_id: int):
    """The old code stops at once."""
    buzzer = get_object_or_404(Buzzer.objects.select_for_update(of=("self",)).select_related("table"), pk=buzzer_id)
    buzzer.code, buzzer.seen_at, buzzer.ring_until = new_code(), None, None
    buzzer.save(update_fields=["code", "seen_at", "ring_until"])
    record(request, "buzzers_changed", subject=buzzer, new_code=True)
    return everything()


@router.post("/buzzers/{int:buzzer_id}/test", auth=SETS_UP)
@transaction.atomic
def test_buzzer(request, buzzer_id: int):
    """Rings for ten seconds."""
    ring(get_object_or_404(Buzzer.objects.select_for_update(of=("self",)).select_related("table"), pk=buzzer_id, is_on=True), TEST)
    return everything()


@router.delete("/buzzers/{int:buzzer_id}", auth=SETS_UP)
@transaction.atomic
def remove_buzzer(request, buzzer_id: int):
    buzzer = get_object_or_404(Buzzer.objects.select_related("table"), pk=buzzer_id)
    record(request, "buzzers_changed", subject=buzzer, removed=True)
    buzzer.delete()
    return everything()
