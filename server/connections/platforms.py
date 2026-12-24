"""Orders from delivery apps, such as Zomato and Swiggy. They come signed, and staff say yes or no to each.

The apps do not open their systems to everybody. So this takes one plain form, which the app itself or a program in between has to send.
Under section 9(5) of the CGST Act the app pays the GST on restaurant service that it sells and writes the invoice for the guest.
"""

import json

from django.shortcuts import get_object_or_404
from ninja import Router
from pydantic import ValidationError

from people.access import Problem, needs
from restroflow.secret import opened
from service.models import Order

from .incoming import OrderIn, take
from .messages import is_signed
from .models import NotTaken, Platform

router = Router()


def read_order(body):
    try:
        return OrderIn.model_validate_json(body)
    except ValidationError as error:
        wrong = {".".join(str(part) for part in one["loc"]) or "form": one["msg"] for one in error.errors()}
        raise Problem(422, "check_fields", "This order is not written the way we read it.", wrong) from None


def number_in(body):
    """The number of an order that we cannot read, so that staff can ask the app about it."""
    try:
        return str(json.loads(body)["number"]).replace("\0", "").strip()[:40] or "?"
    except (ValueError, KeyError, TypeError, RecursionError):
        return "?"


@router.post("/orders-from/{code}", auth=None)
def take_order(request, code: str):
    platform = Platform.objects.filter(code=code, is_on=True).first()
    if not platform or not is_signed(request, opened("message secret", platform.secret)):
        raise Problem(403, "wrong_signature", "This address is switched off, or the message is not signed with its secret.")
    try:
        data = read_order(request.body)
        order = take(f"platform {platform.id}", data, source=Order.Source.PLATFORM, came_from=platform.name, waits=True, gst_by_app=platform.pays_gst)
    except Problem as problem:
        NotTaken.objects.update_or_create(platform=platform, number=number_in(request.body), defaults={"why": str(problem)[:300], "is_seen": False})
        raise
    NotTaken.objects.filter(platform=platform, number=data.number).delete()
    return {"order": order.id, "number": order.their_number, "status": order.status}


def not_taken():
    return [
        {"id": row.id, "platform": row.platform.name, "number": row.number, "why": row.why, "at": row.at}
        for row in NotTaken.objects.filter(is_seen=False).select_related("platform")[:50]
    ]


@router.post("/orders-from/not-taken/{int:row_id}/seen", auth=needs("handle_guest_orders"))
def mark_seen(request, row_id: int):
    row = get_object_or_404(NotTaken, pk=row_id)
    row.is_seen = True
    row.save(update_fields=["is_seen", "at"])
    return {"not_taken": not_taken()}
