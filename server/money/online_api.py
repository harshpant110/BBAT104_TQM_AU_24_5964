"""Payments through a provider, and its keys."""

from typing import Annotated, Literal

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field, StringConstraints

from people.access import Problem, needs
from people.audit import changes, record
from people.fields import Limited, Reason
from restaurant.models import Restaurant
from restaurant.words import rupees

from . import bills, online
from .api import PAGE
from .models import OnlinePayment, OnlineRefund
from .providers import PROVIDERS, Refused, Unclear

router = Router()


def online_refund_dict(r):
    return {"id": r.id, "amount": r.amount, "status": r.status, "status_name": r.get_status_display(), "problem": r.problem, "reason": r.reason, "at": r.at}


def online_dict(p):
    return {
        "id": p.id, "key": p.key, "order_id": p.order_id, "place": p.order.place, "bill_id": p.payment and p.payment.bill_id,
        "bill": p.payment.bill.number if p.payment else "", "provider": PROVIDERS[p.provider].label, "is_live": p.is_live,
        "method": p.get_method_display(), "amount": p.amount, "status": p.status, "status_name": p.get_status_display(), "made_at": p.made_at,
        "paid_at": p.paid_at, "paid_amount": p.paid_amount, "paid_ref": p.paid_ref, "problem": p.problem,
        "solved_by": bills.name_of(p.solved_by) if p.solved_by else "", "solved_note": p.solved_note,
        "refunds": [online_refund_dict(r) for r in p.refunds.all()],
    }  # fmt: skip


@router.get("/online-payments", auth=needs("take_payments", "see_sales"))
def list_online_payments(request, status: Literal["", "open", "paid", "closed", "odd", "returned"] = "", text: Limited(60) = "", page: int = 1):
    """Payments that need a look come first."""
    rows = OnlinePayment.objects.select_related("order__table", "payment__bill", "solved_by").prefetch_related("refunds")
    if status:
        rows = rows.filter(status=status)
    if text:
        match = Q(paid_ref__icontains=text) | Q(key__iexact=text) | Q(payment__bill__number__icontains=text)
        rows = rows.filter(match | Q(order__number__icontains=text.lstrip("#")))
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    found = list(rows[start : start + PAGE + 1])
    odd = OnlinePayment.objects.filter(status="odd", solved_by=None).select_related("order__table", "payment__bill", "solved_by")
    refused = [
        {
            "id": r.id, "amount": r.amount, "provider": PROVIDERS[r.online.provider].label, "provider_ref": r.provider_ref, "problem": r.problem, "at": r.at,
            "order_id": r.online.order_id, "place": r.online.order.place, "is_counted": bool(r.refund_id),
        }
        for r in OnlineRefund.objects.filter(status="failed", solved_by=None).select_related("online__order__table")
    ]  # fmt: skip
    return {
        "refused": refused,
        "odd": [online_dict(p) for p in odd.prefetch_related("refunds")],
        "payments": [online_dict(p) for p in found[:PAGE]],
        "more": len(found) > PAGE,
    }


@router.post("/online-payments/{int:page_id}/ask", auth=needs("take_payments"))
def ask_provider(request, page_id: int):
    """Asks the provider now, for a guest who is standing at the counter."""
    return online_dict(online.settle(get_object_or_404(OnlinePayment, pk=page_id).id))


class SolveIn(Schema):
    give_back: bool
    note: Reason


SETTLES = needs("give_refunds", "edit_money_rules")


@router.post("/online-payments/{int:page_id}/solve", auth=SETTLES)
def solve_odd(request, page_id: int, data: SolveIn):
    return online_dict(online.settle_odd(request, page_id, data.give_back, data.note))


class NoteIn(Schema):
    note: Reason


@router.post("/online-refunds/{int:refund_id}/solve", auth=SETTLES)
@transaction.atomic
def solve_refused_refund(request, refund_id: int, data: NoteIn):
    """Somebody checked it at the provider. Moves no money."""
    row = get_object_or_404(OnlineRefund.objects.select_for_update(of=("self",)).select_related("online__order"), pk=refund_id)
    if row.status != "failed" or row.solved_by_id:
        raise Problem(409, "already_decided", "This was already settled.")
    row.solved_by, row.solved_note = request.user, data.note
    row.save(update_fields=["solved_by", "solved_note"])
    record(request, "online_refund_solved", subject=row.online.order, reason=data.note, amount=rupees(row.amount))
    return {}


def provider_state():
    restaurant = Restaurant.current()
    saved = {(k.provider, k.is_live): k for k in online.ProviderKeys.objects.all()}
    return {
        "provider": restaurant.payment_provider,
        "is_live": restaurant.payments_are_live,
        "is_ready": online.is_ready(),
        "practice_server": settings.PRACTICE_PAYMENTS,
        "address": f"{settings.PUBLIC_URL}/api/pay/message/",
        "providers": [
            {
                "code": code, "name": kind.label, "fields": [{"code": field, "name": label, "hint": kind.hints.get(field, "")} for field, label in kind.fields.items()],
                "how": kind.how, "limits": kind.limits, "docs": kind.docs,
                **{
                    side: {"saved": bool(saved.get((code, live))), "checked_at": saved[code, live].checked_at if (code, live) in saved else None}
                    for side, live in (("test", False), ("live", True))
                },
            }
            for code, kind in PROVIDERS.items()
            if kind.fields or settings.PRACTICE_PAYMENTS
        ],
        "others": restaurant.other_gateways,
    }  # fmt: skip


OWNER_MONEY = needs("edit_money_rules")


@router.get("/payment-provider", auth=OWNER_MONEY)
def read_provider(request):
    """Which provider is connected. Saved keys are never shown again."""
    return provider_state()


def accepted(provider):
    """Asks the provider whether it knows these keys."""
    try:
        provider.check()
    except Refused as why:
        raise Problem(409, "keys_refused", f"{provider.label} did not accept these keys: {why}") from None
    except Unclear:
        raise Problem(503, "provider_silent", f"{provider.label} does not answer at the moment. Nothing was changed. Try again soon.") from None


class KeysIn(Schema):
    provider: Literal[tuple(code for code, kind in PROVIDERS.items() if kind.fields)]
    is_live: bool
    keys: dict[str, Limited(300, 1)]


@router.put("/payment-provider/keys", auth=OWNER_MONEY)
@transaction.atomic
def save_provider_keys(request, data: KeysIn):
    """Saves a set of keys after the provider accepted them."""
    kind, before = PROVIDERS[data.provider], online.provider_for(data.provider, data.is_live)
    keys = {**(before.keys if before else {}), **{f: key for f, key in data.keys.items() if f in kind.fields}}  # what is left out stays
    if missing := {f: "Fill this in." for f in kind.fields if f not in keys}:
        raise Problem(422, "keys_missing", "Fill in every key.", missing)
    accepted(kind(keys, data.is_live))
    online.save_keys(data.provider, data.is_live, keys)
    online.ProviderKeys.objects.filter(provider=data.provider, is_live=data.is_live).update(checked_at=timezone.now())
    record(request, "provider_keys_saved", subject=kind.label, kind="real money" if data.is_live else "test")
    return provider_state()


Side = Literal["test", "live"]


@router.post("/payment-provider/{provider}/{side}/check", auth=OWNER_MONEY)
def check_provider_keys(request, provider: str, side: Side):
    keys = online.provider_for(provider, side == "live")
    if not keys:
        raise Problem(404, "no_keys", "There are no such keys.")
    accepted(keys)
    online.ProviderKeys.objects.filter(provider=provider, is_live=side == "live").update(checked_at=timezone.now())
    return provider_state()


@router.delete("/payment-provider/{provider}/{side}", auth=OWNER_MONEY)
@transaction.atomic
def forget_provider_keys(request, provider: str, side: Literal["test", "live", "all"]):
    """The keys that are in use can go too: then guests cannot pay online any more."""
    restaurant = Restaurant.objects.select_for_update().get()
    rows = online.ProviderKeys.objects.filter(provider=provider, **({} if side == "all" else {"is_live": side == "live"}))
    if not rows:
        raise Problem(404, "no_keys", "There are no such keys.")
    if restaurant.payment_provider == provider and rows.filter(is_live=restaurant.payments_are_live).exists():
        restaurant.payment_provider, restaurant.payments_are_live = "", False
        restaurant.save(update_fields=["payment_provider", "payments_are_live"])
    sides = [row.is_live for row in rows]
    pages = OnlinePayment.objects.filter(provider=provider, is_live__in=sides)
    if pages.filter(Q(status="open") | Q(refunds__status__in=["asked", "accepted"])).exists():
        raise Problem(
            409, "in_use", "A payment or a refund is still on its way through these keys. Try again later."
        )  # without them nobody could ask what became of it
    rows.delete()
    record(request, "provider_keys_removed", subject=PROVIDERS[provider].label, kind=side)
    return provider_state()


class GatewayIn(Schema):
    name: Limited(60, 2)
    url: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300, pattern=r"^https://[^\s]+$")]


class GatewaysIn(Schema):
    others: list[GatewayIn] = Field(max_length=20)


@router.put("/payment-provider/others", auth=OWNER_MONEY)
def change_other_gateways(request, data: GatewaysIn):
    """Only names with a link, to remember them. No payments go through them."""
    Restaurant.objects.update(other_gateways=data.dict()["others"])
    return provider_state()


GO_LIVE = "ENABLE LIVE PAYMENTS"


class ChooseProviderIn(Schema):
    provider: Literal["", *PROVIDERS]
    is_live: bool = False
    confirm: Limited(30) = ""


@router.put("/payment-provider", auth=OWNER_MONEY)
@transaction.atomic
def choose_provider(request, data: ChooseProviderIn):
    restaurant = Restaurant.objects.select_for_update().get()
    kind = PROVIDERS.get(data.provider)
    if kind and not kind.fields and not settings.PRACTICE_PAYMENTS:
        raise Problem(409, "no_practice", "The practice provider only works on a demo server.")
    if data.is_live and (not kind or not kind.fields):
        raise Problem(409, "no_practice", "This provider has no real payments.")
    if kind and not online.provider_for(data.provider, data.is_live):
        raise Problem(409, "no_keys", f"Save the {'live' if data.is_live else 'test'} keys of {kind.label} first.")
    if data.is_live and not restaurant.payments_are_live and data.confirm != GO_LIVE:
        raise Problem(422, "not_confirmed", f"Type {GO_LIVE} to take real money.", {"confirm": f"Type {GO_LIVE}."})
    if data.is_live and not restaurant.payments_are_live:
        accepted(online.provider_for(data.provider, True))
    before = {"provider": restaurant.payment_provider or "none", "real_money": restaurant.payments_are_live}
    restaurant.payment_provider, restaurant.payments_are_live = data.provider, data.is_live
    restaurant.save(update_fields=["payment_provider", "payments_are_live"])
    changed = changes(before, {"provider": data.provider or "none", "real_money": data.is_live})
    if changed:
        record(request, "provider_changed", subject=kind.label if kind else "No provider", **changed)
    return provider_state()
