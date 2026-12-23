"""Tags on the tables: a guest holds a phone to one, and each tap gives another proof that the phone is really there.

The tags are of the kind NTAG 424 DNA. A phone that touches one opens our address with two values at the end: who the tag is and how
often it was read, locked with its first key, and a signature made with its second key. NXP describes this in its note AN12196. A copy
of the address is worth nothing, because each count is good for one tap only. A plain tag without keys can carry the printed link.
"""

import json
import secrets
from datetime import timedelta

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
from service.kitchen import Wait, new_ticket
from service.models import Order, Table
from service.orders import free_table, priced_lines

from . import orders
from .models import Seat, Tag, Tap
from .visitors import Guest, device_of, slow_down

router = Router()
SETS_UP = needs("manage_tables")
VALID = timedelta(minutes=30)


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
    return Tap.objects.filter(device=device, tag__table=table, at__gt=timezone.now() - VALID).select_related("tag").first()


def table_to_open(device):
    """The table this phone was held to, if its first order may open it or somebody opened it already."""
    if not device or not is_on():
        return None
    tap = Tap.objects.filter(device=device, at__gt=timezone.now() - VALID, tag__table__is_active=True).select_related("tag__table").order_by("-id").first()
    return tap.tag.table if tap and (Restaurant.current().tags_open_tables or orders.open_order(tap.tag.table)) else None


class TapIn(Schema):
    who: Limited(64)
    proof: Limited(32)


@router.post("/site/tags/{code}/tap", auth=Guest())
@transaction.atomic
def tap_table(request, response: HttpResponse, code: str, data: TapIn):
    slow_down(request, "tap", 60)
    tag = get_object_or_404(Tag.objects.select_for_update(of=("self",)).select_related("table"), code=code, table__is_active=True)
    again = Problem(409, "tap_again", "Please hold your phone to the tag on the table once more.")
    if not is_on():
        return {"table_code": tag.table.code}  # then it is no more than the printed code
    keys = opened("table tag", tag.keys)
    found = keys and read_tap(data.who, data.proof, *(bytes.fromhex(key) for key in json.loads(keys)[1:]))
    if not found or found[0] != (tag.number or found[0]) or found[1] <= tag.count:
        raise again
    tag.number, tag.count, tag.tapped_at = *found, timezone.now()
    tag.save(update_fields=["number", "count", "tapped_at"])
    device = device_of(request, response)
    Tap.objects.filter(device=device).delete()
    Tap.objects.create(tag=tag, device=device)
    return {"table_code": tag.table.code}


@transaction.atomic
def order_by_tap(request, code, *, name, key, items):
    """The first real order opens the table. Until then a tap changes nothing."""
    table = orders.table_by_code(code)
    Table.objects.select_for_update(of=("self",)).get(pk=table.pk)
    already = Order.objects.filter(key=key).first()
    if already and orders.seat_at(already, request.device):
        return already
    tap = tap_of(request.device, table)
    if not tap:
        raise Problem(409, "tap_again", "Please hold your phone to the tag on the table once more.")
    order = orders.open_order(table)
    if order:  # somebody opened it in the meantime
        orders.join(table, request.device, name)
        orders.order_at_table(request, order.id, key=key, items=items)
        return order
    restaurant = Restaurant.current()
    orders.refuse_if_paused(restaurant)
    try:
        if not restaurant.tags_open_tables:
            raise Problem(409, "table_closed", "")
        table = free_table(table.id)
    except Problem:  # kept, booked or not cleaned yet: that is for the staff to say
        raise Problem(409, "table_closed", "This table is not open yet. Please ask your waiter to open it.") from None
    order = Order.objects.create(
        key=key, kind=Order.Kind.DINE_IN, table=table, waiter=table.waiter or tap.tag.made_by, day=restaurant.day_of(), customer=request.customer
    )
    Seat.objects.create(order=order, device=request.device, name=name, way=Seat.Way.TAG)
    tap.delete()
    new_ticket(order, priced_lines(items, by_guest=True), key=key, waits_for=Wait.STAFF if restaurant.first_table_order_waits else "")
    record(request, "table_opened_by_guest", who="Guest", subject=order)
    return order


# ---------------------------------------------------------------- setting them up


def tags_dict():
    restaurant = Restaurant.current()
    return {
        "tag_ordering": restaurant.tag_ordering, "tags_open_tables": restaurant.tags_open_tables, "table_ordering": restaurant.table_ordering,
        "tags": [
            {"id": t.id, "table_id": t.table_id, "table": t.table.name, "number": t.number.upper(), "count": t.count, "tapped_at": t.tapped_at}
            for t in Tag.objects.filter(table__is_active=True).select_related("table")
        ],
        "tables": [{"id": t.id, "name": t.name} for t in Table.objects.filter(is_active=True)],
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


@router.post("/table-tags", auth=SETS_UP)
@transaction.atomic
def add_tag(request, data: TagIn):
    table = get_object_or_404(Table, pk=data.table_id, is_active=True)
    keys = locked("table tag", json.dumps([secrets.token_hex(16) for _ in range(3)]))
    tag = Tag.objects.create(table=table, keys=keys, made_by=request.user)
    record(request, "tag_added", subject=table)
    return {"id": tag.id, **tags_dict()}


@router.post("/table-tags/{int:tag_id}/keys", auth=SETS_UP)
def show_keys(request, tag_id: int):
    """What has to be written on the tag. Each look at it is in the audit log."""
    tag = get_object_or_404(Tag.objects.select_related("table"), pk=tag_id)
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
