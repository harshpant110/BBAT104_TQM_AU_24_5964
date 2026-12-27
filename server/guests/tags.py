"""Tags on the tables: a guest holds a phone to one, and each tap gives another proof that the phone is really there.

The tags are of the kind NTAG 424 DNA. A phone that touches one opens our address with two values at the end: who the tag is and how
often it was read, locked with its first key, and a signature made with its second key. NXP describes this in its note AN12196. A copy
of the address is worth nothing, because each count is good for one tap only. A plain tag without keys can carry the printed link.
"""

import json
import secrets
from datetime import timedelta
from urllib.parse import parse_qs, urlsplit

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.cmac import CMAC
from django.conf import settings
from django.db import transaction
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.crypto import constant_time_compare
from ninja import Router, Schema

from people.access import Problem, needs
from people.audit import record
from people.fields import Limited
from restaurant.api import save
from restaurant.models import Restaurant
from restroflow.secret import locked, opened
from service.kitchen import new_ticket
from service.models import Order, Table
from service.orders import free_table, priced_lines

from . import orders
from .models import Seat, Tag, Tap, Touch
from .visitors import Guest, device_of, slow_down

router = Router()
SETS_UP = needs("manage_tables")
VALID = timedelta(minutes=30)
TOUCHES = 100  # kept to look at


def signed(key, message):
    mac = CMAC(algorithms.AES(key))
    mac.update(message)
    return mac.finalize()


def read_tap(who, proof, first_key, second_key):
    """(the tag's own number, how often it was read), or None when the keys do not fit."""
    try:
        who, proof = bytes.fromhex(who), bytes.fromhex(proof)
    except ValueError:
        return None
    if len(who) != 16 or len(proof) != 8:
        return None
    lock = Cipher(algorithms.AES(first_key), modes.CBC(bytes(16))).decryptor()
    plain = lock.update(who) + lock.finalize()
    if plain[0] != 0xC7:  # number and count are both there, and the number has 7 bytes
        return None
    number, count = plain[1:8], plain[8:11]
    session = signed(second_key, bytes.fromhex("3cc300010080") + number + count)
    if not constant_time_compare(signed(session, b"")[1::2], proof):
        return None
    return number.hex(), int.from_bytes(count, "little")


def is_on():
    restaurant = Restaurant.current()
    return restaurant.table_ordering and restaurant.tag_ordering


def tap_of(device, table):
    """A tap of this phone on this table that still counts."""
    if not device or not is_on():
        return None
    return Tap.objects.filter(device=device, tag__table=table, tag__is_on=True, at__gt=timezone.now() - VALID).select_related("tag").first()


def table_to_open(device):
    """The table this phone was held to, if its first order may open it or somebody opened it already."""
    if not device or not is_on():
        return None
    tap = (
        Tap.objects.filter(device=device, at__gt=timezone.now() - VALID, tag__is_on=True, tag__table__is_active=True)
        .select_related("tag__table")
        .order_by("-id")
        .first()
    )
    return tap.tag.table if tap and (Restaurant.current().tags_open_tables or orders.open_order(tap.tag.table)) else None


class TapIn(Schema):
    who: Limited(64)
    proof: Limited(32)


def look_at(tag, who, proof):
    """(what the tag said about itself, what is wrong with it)."""
    keys = tag.keys and opened("table tag", tag.keys)
    found = keys and read_tap(who, proof, *(bytes.fromhex(key) for key in json.loads(keys)[1:]))
    if not found:
        return None, "The keys do not fit"
    if found[0] != (tag.number or found[0]):
        return found, "Another tag with the same keys"
    return found, "" if found[1] > tag.count else "Used before, or a copied address"


@router.post("/site/tags/{code}/tap", auth=Guest())
def tap_table(request, response: HttpResponse, code: str, data: TapIn):
    slow_down(request, "tap", 60)
    tag, problem = take_tap(request, response, code, data)
    if problem:  # after the end of the transaction, so that the list of touches keeps it
        if not tag.is_on:
            raise Problem(409, "tag_off", "Please order with your waiter.")
        raise Problem(409, "tap_again", "Please hold your phone to the tag on the table once more.")
    return {"table_code": tag.table.code}


@transaction.atomic
def take_tap(request, response, code, data):
    tag = get_object_or_404(Tag.objects.select_for_update(of=("self",)).select_related("table"), code=code, table__is_active=True)
    if not is_on():
        return tag, ""  # then it is no more than the printed code
    found, problem = look_at(tag, data.who, data.proof) if tag.is_on else (None, "Switched off")
    touch = Touch.objects.create(tag=tag, problem=problem)
    if touch.id % 20 == 0:
        Touch.objects.exclude(pk__in=Touch.objects.values("pk")[:TOUCHES]).delete()
    if problem:
        return tag, problem
    tag.number, tag.count, tag.tapped_at = *found, timezone.now()
    tag.save(update_fields=["number", "count", "tapped_at"])
    device = device_of(request, response)
    Tap.objects.filter(device=device).delete()
    Tap.objects.create(tag=tag, device=device)
    return tag, ""


@transaction.atomic
def order_by_tap(request, code, *, name, key, items, pay_now=False):
    """The first real order opens the table. Until then a tap changes nothing."""
    table = orders.table_by_code(code)
    Table.objects.select_for_update(of=("self",)).get(pk=table.pk)
    already = Order.objects.filter(key=key).first()
    if already and orders.seat_at(already, request.device):
        return already
    tap = tap_of(request.device, table)
    if not tap:
        raise Problem(409, "tap_again", "Please hold your phone to the tag on the table once more.")
    order, restaurant = orders.open_order(table), Restaurant.current()
    if order and not orders.visit_of(order) and restaurant.tags_open_tables:
        orders.open_visit(order)
    if order and orders.visit_of(order):  # somebody opened it in the meantime
        orders.join(table, request.device, name)
        orders.order_at_table(request, order.id, key=key, items=items, pay_now=pay_now)
        return order
    orders.refuse_if_paused(restaurant)
    try:
        if not restaurant.tags_open_tables:
            raise Problem(409, "table_closed", "")
        table = free_table(table.id, for_strangers=True)
    except Problem:  # kept, booked or not cleaned yet: that is for the staff to say
        raise Problem(409, "table_closed", "This table is not open yet. Please ask your waiter to open it.") from None
    order = Order.objects.create(
        key=key, kind=Order.Kind.DINE_IN, table=table, waiter=table.waiter or tap.tag.made_by, day=restaurant.day_of(), customer=request.customer
    )
    orders.open_visit(order)
    Seat.objects.create(order=order, device=request.device, name=name, way=Seat.Way.TAG)
    tap.delete()
    new_ticket(order, priced_lines(items, by_guest=True), key=key, waits_for=orders.waiting_for(restaurant.first_table_order_waits, pay_now))
    record(request, "table_opened_by_guest", who="Guest", subject=order)
    return order


# ---------------------------------------------------------------- setting them up


def tags_dict():
    restaurant = Restaurant.current()
    return {
        "tag_ordering": restaurant.tag_ordering, "tags_open_tables": restaurant.tags_open_tables, "table_ordering": restaurant.table_ordering,
        "tags": [
            {"id": t.id, "table_id": t.table_id, "table": t.table.name, "name": t.name, "is_on": t.is_on, "off_reason": t.off_reason, "number": t.number.upper(), "count": t.count, "tapped_at": t.tapped_at,
             "is_secure": bool(t.keys), "key_version": t.key_version, "replaces": t.replaces_id is not None}
            for t in Tag.objects.filter(table__is_active=True).select_related("table")
        ],
        "tables": [{"id": t.id, "name": t.name, "section": t.section} for t in Table.objects.filter(is_active=True)],
    }  # fmt: skip


@router.get("/table-tags", auth=SETS_UP)
def list_tags(request):
    return tags_dict()


class TagRules(Schema):
    tag_ordering: bool
    tags_open_tables: bool


@router.put("/table-tags/rules", auth=SETS_UP)
def save_tag_rules(request, data: TagRules):
    save(request, data, "tag_rules_changed")
    return tags_dict()


class TagIn(Schema):
    table_id: int
    name: Limited(40) = ""
    is_secure: bool = True  # or an ordinary card, which only opens the table's printed link


def new_keys():
    return locked("table tag", json.dumps([secrets.token_hex(16) for _ in range(3)]))


@router.post("/table-tags", auth=SETS_UP)
@transaction.atomic
def add_tag(request, data: TagIn):
    table = get_object_or_404(Table, pk=data.table_id, is_active=True)
    tag = Tag.objects.create(table=table, name=data.name, keys=new_keys() if data.is_secure else "", made_by=request.user)
    record(request, "tag_added", subject=table)
    return {"id": tag.id, **tags_dict()}


@router.get("/table-tags/{int:tag_id}/touches", auth=SETS_UP)
def list_touches(request, tag_id: int):
    found = get_object_or_404(Tag, pk=tag_id).touches.all()[:TOUCHES]
    return {"touches": [{"id": t.id, "at": t.at, "problem": t.problem} for t in found]}


@router.post("/table-tags/{int:tag_id}/replace", auth=SETS_UP)
@transaction.atomic
def replace_tag(request, tag_id: int):
    """A new tag for the same table. The old one is off for good, and stays in the list."""
    old = get_object_or_404(Tag.objects.select_for_update(of=("self",)).select_related("table"), pk=tag_id)
    old.is_on, old.off_reason = False, "Replaced"
    old.save(update_fields=["is_on", "off_reason"])
    tag = Tag.objects.create(table=old.table, name=old.name, keys=new_keys() if old.keys else "", made_by=request.user, replaces=old)
    record(request, "tag_added", subject=old.table, reason="Replaces an older tag")
    return {"id": tag.id, **tags_dict()}


class TagChangeIn(Schema):
    name: Limited(40) = ""
    is_on: bool = True
    off_reason: Limited(300) = ""


@router.put("/table-tags/{int:tag_id}", auth=SETS_UP)
@transaction.atomic
def change_tag(request, tag_id: int, data: TagChangeIn):
    """A tag that is switched off opens nothing, also for a phone that was held to it a moment ago."""
    tag = get_object_or_404(Tag.objects.select_for_update(of=("self",)).select_related("table"), pk=tag_id)
    if not data.is_on and len(data.off_reason) < 3:
        raise Problem(422, "say_why", "Say why.", {"off_reason": "Such as lost, broken or taken away."})
    tag.name, tag.is_on, tag.off_reason = data.name, data.is_on, "" if data.is_on else data.off_reason
    tag.save(update_fields=["name", "is_on", "off_reason"])
    record(request, "tag_changed", subject=tag.table, reason=tag.off_reason, name=tag.name, is_on=tag.is_on)
    return tags_dict()


@router.post("/table-tags/{int:tag_id}/new-keys", auth=SETS_UP)
@transaction.atomic
def renew_keys(request, tag_id: int):
    """For a new tag in place of this one, or when somebody saw the keys. The old tag stops at once."""
    tag = get_object_or_404(Tag.objects.select_for_update(of=("self",)).select_related("table"), pk=tag_id)
    if not tag.keys:
        raise Problem(409, "no_keys", "An ordinary card has no keys.")
    tag.keys, tag.number, tag.count, tag.tapped_at, tag.key_version = new_keys(), "", 0, None, tag.key_version + 1
    tag.save(update_fields=["keys", "number", "count", "tapped_at", "key_version"])
    tag.taps.all().delete()
    record(request, "tag_changed", subject=tag.table, new_keys=True)
    return tags_dict()


class AddressIn(Schema):
    address: Limited(500, 5)


@router.post("/table-tags/check", auth=SETS_UP)
@transaction.atomic
def check_address(request, data: AddressIn):
    """What an address that a tag opened says. The first good one ties the tag to its chip. It uses nothing up:
    the same address still works after it."""
    found = urlsplit(data.address)
    asked = parse_qs(found.query)
    tag = Tag.objects.select_for_update(of=("self",)).select_related("table").filter(code=found.path.rstrip("/").rpartition("/")[2]).first()
    if not tag:
        return {"table": "", "problem": "This is not the address of a tag here", "number": "", "count": 0}
    said, problem = look_at(tag, asked.get("e", [""])[0], asked.get("c", [""])[0])
    number, count = said or ("", 0)
    if number and not problem and tag.is_on and not tag.number:
        tag.number, tag.tapped_at = number, timezone.now()
        tag.save(update_fields=["number", "tapped_at"])
    return {"table": tag.table.name, "problem": problem or ("" if tag.is_on else "Switched off"), "number": number.upper(), "count": count}


@router.post("/table-tags/{int:tag_id}/keys", auth=SETS_UP)
def show_keys(request, tag_id: int):
    """What has to be written on the tag. Each look at it is in the audit log."""
    tag = get_object_or_404(Tag.objects.select_related("table"), pk=tag_id)
    if not tag.keys:
        return {"address": f"{settings.PUBLIC_URL}/t/{tag.table.code}", "keys": []}
    keys = opened("table tag", tag.keys)
    if not keys:
        raise Problem(409, "keys_lost", "These keys can no longer be read. Remove the tag and add it again.")
    record(request, "tag_keys_shown", subject=tag.table)
    return {"address": f"{settings.PUBLIC_URL}/tag/{tag.code}?e={'0' * 32}&c={'0' * 16}", "keys": [key.upper() for key in json.loads(keys)]}


@router.delete("/table-tags/{int:tag_id}", auth=SETS_UP)
@transaction.atomic
def remove_tag(request, tag_id: int):
    tag = get_object_or_404(Tag.objects.select_related("table"), pk=tag_id)
    record(request, "tag_removed", subject=tag.table)
    tag.delete()
    return tags_dict()
