"""Tells other systems what happens here, with signed messages that are tried again when nobody answers.

The clock looks once a minute for what is new, so no order or booking can be forgotten because some screen forgot to say it. The messages
follow the Standard Webhooks rules (standardwebhooks.com), so most languages have a ready-made check for the signature.
"""

import base64
import hashlib
import hmac
import http.client
import ipaddress
import json
import secrets
import socket
import ssl
import time
from datetime import timedelta
from urllib.parse import urlsplit

from django.db.models import Count, Q
from django.utils import timezone

from guests.api import with_lines
from regulars.models import Letter
from restroflow.clock import each
from restroflow.secret import opened
from service.models import Booking, Order

from .keys import order_dict
from .models import Address, Message

EVENTS = {"order_made": "An order is made", "order_paid": "An order is paid", "order_cancelled": "An order is cancelled", "booking_made": "A booking is made", "letter_made": "A list of customers to message is made"}
WAITS = [1, 5, 30, 120, 720]  # minutes after each try that failed
KEPT, STILL_NEW = timedelta(days=30), timedelta(days=25)

# ---------------------------------------------------------------- signatures


def new_secret():
    return "whsec_" + base64.b64encode(secrets.token_bytes(32)).decode()


def signature(secret, uid, at, body):
    key = base64.b64decode(secret.removeprefix("whsec_"))
    return "v1," + base64.b64encode(hmac.new(key, f"{uid}.{at}.".encode() + body, hashlib.sha256).digest()).decode()


def is_signed(request, secret):
    """Whether a message to us carries a fresh signature made with this secret. There may be several of them, after a change of secrets."""
    uid, at = request.headers.get("webhook-id", ""), request.headers.get("webhook-timestamp", "")
    if not secret or not at.isdecimal() or len(at) > 12 or abs(time.time() - int(at)) > 300:
        return False
    right = signature(secret, uid, at, request.body)
    return any(hmac.compare_digest(right.encode(), one.encode()) for one in request.headers.get("webhook-signature", "").split(" "))


# ---------------------------------------------------------------- where a message may go


class NotThere(Exception):
    """Says in one sentence why an address cannot get messages."""


class NotFound(NotThere):
    """The name leads nowhere just now. That can be different in a minute."""


def parts(url):
    """(host, port, path) of an address on the internet."""
    try:
        found = urlsplit(url)
        port = found.port or 443
    except ValueError:
        raise NotThere("This is not a web address.") from None
    if found.scheme != "https" or not found.hostname or found.username or "@" in found.netloc or not url.isascii() or not url.isprintable() or " " in url:
        raise NotThere("Write the whole address, starting with https://.")
    return found.hostname, port, (found.path or "/") + (f"?{found.query}" if found.query else "")


def number_of(host, port):
    """The number behind a name. Never one inside our own network, so nobody can use this server to reach what only it can reach.
    shortcut: IPv4 only, extend when somebody needs a receiver without it."""
    try:
        found = {row[4][0] for row in socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM)}
    except (OSError, UnicodeError):
        raise NotFound("No such address was found.") from None
    if not all(ipaddress.ip_address(one).is_global and not ipaddress.ip_address(one).is_multicast for one in found):
        raise NotThere("This address is inside your own network. Messages only go to systems on the internet.")
    return min(found)


class Line(http.client.HTTPSConnection):
    """Goes to the number that was checked, so a name cannot lead somewhere else a moment later. Still checks the certificate of the name."""

    def __init__(self, host, port, number):
        self.context = ssl.create_default_context()
        super().__init__(host, port, timeout=5, context=self.context)
        self.number = number

    def connect(self):
        self.sock = self.context.wrap_socket(socket.create_connection((self.number, self.port), self.timeout), server_hostname=self.host)


def send(url, headers, body):
    """The number it answered with. Does not follow where the answer points."""
    line = None
    try:
        host, port, path = parts(url)
        line = Line(host, port, number_of(host, port))
        line.request("POST", path, body, headers)
        return line.getresponse().status
    except ssl.SSLError:
        raise NotThere("Its certificate is not valid.") from None
    except (OSError, http.client.HTTPException):
        raise NotThere("It did not answer.") from None
    finally:
        if line:
            line.close()


def post(url, headers, body):
    """Whether it arrived, and what to tell people about it."""
    try:
        status = send(url, headers, body)
    except NotThere as problem:
        return False, str(problem)
    return 200 <= status < 300, f"Answered with {status}"


# ---------------------------------------------------------------- what happened


def news():
    """(event, rows) of what may have to be told. A second bill for a table is not a new order, and joining two is no cancelling."""
    now = timezone.now()
    recent = Order.objects.filter(Q(status="open") | Q(closed_at__gt=now - timedelta(days=2)), opened_at__gt=now - STILL_NEW).order_by("id")
    yield "order_made", recent.filter(split_from=None)
    yield "order_paid", recent.filter(is_paid=True)
    yield "order_cancelled", recent.filter(status="cancelled").exclude(ended="joined")
    yield "booking_made", Booking.objects.filter(made_at__gt=now - timedelta(days=2)).order_by("id")
    yield "letter_made", Letter.objects.filter(way=Letter.Way.PHONE, at__gt=now - timedelta(days=2)).annotate(people=Count("recipients")).order_by("id")


def about(thing):
    if isinstance(thing, Booking):
        return {"booking": {"id": thing.id, "status": thing.status, "starts_at": thing.starts_at, "guests": thing.guests}}
    if isinstance(thing, Letter):  # who gets it is read with a key that may, see keys.py
        return {"letter": {"id": thing.id, "text": thing.text, "people": thing.people}}
    return {"order": order_dict(thing)}


def written(uid, event, thing=None):
    """Never with names or phone numbers. Whoever needs them asks with a key that may see them."""
    from ninja.responses import NinjaJSONEncoder

    return json.dumps({"id": str(uid), "event": event, "at": timezone.now(), **(about(thing) if thing else {})}, cls=NinjaJSONEncoder)


def collect(address, quiet=False):
    """Writes down what this address was not told yet. Quietly: as if it had been, for what happened before it was added."""
    now, count = timezone.now(), 0
    for event, rows in news():
        if event not in address.events:
            continue
        rows = rows.exclude(pk__in=Message.objects.filter(address=address, event=event).values("subject"))
        for thing in rows[:2000] if quiet or not event.startswith("order") else with_lines(rows)[:200]:
            message = Message(address=address, event=event, subject=thing.pk, next_at=None if quiet else now)
            message.body = "" if quiet else written(message.uid, event, thing)
            message.save()
            count += 1
    return count


def deliver(message):
    at = str(int(time.time()))
    body = message.body.encode()
    secret = opened("message secret", message.address.secret)
    if secret:
        headers = {"Content-Type": "application/json", "User-Agent": "RestroFlow", "webhook-id": str(message.uid), "webhook-timestamp": at, "webhook-signature": signature(secret, message.uid, at, body)}
        arrived, message.answer = post(message.address.url, headers, body)
    else:
        arrived, message.answer = False, "Its secret can no longer be read. Make a new one."
    message.tries += 1
    message.arrived_at = timezone.now() if arrived else None
    again = not arrived and message.subject and message.tries <= len(WAITS)
    message.next_at = timezone.now() + timedelta(minutes=WAITS[message.tries - 1]) if again else None
    message.save(update_fields=["tries", "answer", "arrived_at", "next_at"])
    return arrived


def send_messages():
    """By the clock. An address that does not answer is left alone until the next minute, so it cannot hold up the others."""
    started, silent = time.monotonic(), set()

    def look_for(address_id):
        return collect(Address.objects.get(pk=address_id))

    def send_one(message_id):
        message = Message.objects.select_related("address").get(pk=message_id)
        if message.address_id in silent or time.monotonic() - started > 30:
            return False
        if not deliver(message):
            silent.add(message.address_id)
        return True

    count = each(Address.objects.filter(is_on=True), look_for)
    count += each(Message.objects.filter(next_at__lte=timezone.now(), address__is_on=True).order_by("next_at", "id")[:100], send_one)
    Message.objects.filter(made_at__lt=timezone.now() - KEPT).delete()
    return count


def in_trouble():
    """Addresses that missed something in the last day: three tries failed, or we gave up."""
    late = Message.objects.filter(arrived_at=None, subject__isnull=False, tries__gte=3, made_at__gt=timezone.now() - timedelta(days=2), address__is_on=True)
    return list(Address.objects.filter(pk__in=late.values("address")))
