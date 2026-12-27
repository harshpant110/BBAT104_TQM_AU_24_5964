"""The screens for allergens: what was said, by whom, and what a Manager confirmed. The rules are in stock/allergens.py."""

import hashlib
import re
from typing import Literal

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Field, Router, Schema
from pydantic import AwareDatetime

from people.access import Problem, needs
from people.audit import record
from people.fields import Day, Limited
from restaurant.models import Restaurant
from service.models import ALLERGENS, Dish, Option

from .allergens import KINDS, Known, lock, refresh
from .models import Confirmation, Statement, Supplier
from .recipes import FOR

router = Router()
DECLARES, CONFIRMS = needs("declare_allergens"), needs("confirm_allergens")
READS = needs("declare_allergens", "confirm_allergens", "edit_restaurant")
Kind = Literal[KINDS]


def name_of(code, own=None):
    """What the restaurant calls it, or else what we do."""
    return (own if own is not None else Restaurant.current().allergen_names).get(code) or ALLERGENS.get(code, code)


# ---------------------------------------------------------------- reading


def row(known, kind, thing_id, name, is_active=True):
    found = known.look(kind, thing_id)
    return {
        "kind": kind, "id": thing_id, "name": name, "is_active": is_active, "is_said": (kind, thing_id) in known.said, "state": found["state"],
        "complete": found["complete"], "reviewed": found["reviewed"], "why": found["why"], "alternatives": found["alternatives"],
        "contains": known.with_word(kind, thing_id, "contains"), "may": known.with_word(kind, thing_id, "may"),
        "no": known.with_word(kind, thing_id, "no"), "unknown": known.with_word(kind, thing_id, None),
    }  # fmt: skip


def version_of(restaurant):
    """Changes with everything the settings hold, so two people never write over each other."""
    return hashlib.sha256(repr((restaurant.allergens_on, restaurant.allergens, restaurant.allergen_names, restaurant.allergen_source)).encode()).hexdigest()[
        :16
    ]


def listed(restaurant):
    return [{"code": code, "name": name_of(code, restaurant.allergen_names)} for code in restaurant.allergens]


@router.get("/allergens", auth=READS)
def list_allergens(request):
    restaurant, known = Restaurant.current(), Known()
    dishes, options = Dish.objects.only("name", "is_active").order_by("name", "id"), Option.objects.only("name").order_by("name", "id")
    return {
        "settings": {"enabled": restaurant.allergens_on, "list": listed(restaurant), "source": restaurant.allergen_source, "version": version_of(restaurant)},
        "starting": [{"code": code, "name": name} for code, name in ALLERGENS.items()],
        "suppliers": list(Supplier.objects.filter(is_active=True).order_by("name").values("id", "name")),
        "rows": [
            *(row(known, "item", one.id, one.name, one.is_active) for one in sorted(known.items.values(), key=lambda item: item.name.lower())),
            *(row(known, "dish", one.id, one.name, one.is_active) for one in dishes),
            *(row(known, "option", one.id, one.name) for one in options),
        ] if known.codes else [],
    }  # fmt: skip


def version_dict(statement, suppliers):
    return {
        "id": statement.id, "says": statement.says, "scope": statement.scope or statement.name, "by": statement.by and statement.by.full_name, "at": statement.at,
        "sources": [{**source, "supplier": suppliers.get(source["supplier_id"], "")} for source in statement.evidence],
        "confirmed": [{"id": c.id, "by": c.by.full_name, "at": c.at, "look_again": c.look_again, "is_complete": bool(c.is_complete)} for c in statement.confirmations.all()],
    }  # fmt: skip


@router.get("/allergens/{kind}/{int:thing_id}", auth=READS)
def read_allergens(request, kind: Kind, thing_id: int):
    thing, known = get_object_or_404(FOR[kind], pk=thing_id), Known()
    suppliers = dict(Supplier.objects.values_list("id", "name"))
    said, older = known.said.get((kind, thing_id)), known.older.get((kind, thing_id), [])
    # Only what `known` has seen: one written in between would stand here with a `seen` that does not fit it.
    versions = (
        Statement.objects.filter(pk__in=[one.id for one in (said, *older) if one]).order_by("-id").select_related("by").prefetch_related("confirmations__by")
    )
    return {
        **row(known, kind, thing_id, *known.names[kind, thing_id]),
        "seen": known.seen(kind, thing_id),
        "made_of": [{"kind": what, "id": one, "name": known.names[what, one][0]} for what, one in known.uses(kind, thing_id)],
        "comes_to_complete": bool(said) and known.look(kind, thing_id, Confirmation(statement=said))["complete"],
        "is_origin_unknown": kind == "item" and not thing.is_made and not known.came_from.get(thing_id),
        "versions": [version_dict(statement, suppliers) for statement in versions],
    }


# ---------------------------------------------------------------- saying and confirming


class SourceIn(Schema):
    supplier_id: int | None = None
    reference: Limited(2000, 1)
    evidence_date: Day
    valid_until: AwareDatetime | None = None
    says: dict[Limited(40, 1), Literal["contains", "may", "no"]]


class SaysIn(Schema):
    after: int | None  # the version that was on the screen
    scope: Limited(2000, 1)
    sources: list[SourceIn] = Field(min_length=1, max_length=100)


@router.post("/allergens/{kind}/{int:thing_id}", auth=DECLARES)
@transaction.atomic
def declare_allergens(request, kind: Kind, thing_id: int, data: SaysIn):
    lock()
    thing, known = get_object_or_404(FOR[kind], pk=thing_id), Known()
    if any(not set(source.says) <= set(known.codes) for source in data.sources):
        raise Problem(409, "list_changed", "The list of allergens was changed. Look again and retry.")
    before = known.said.get((kind, thing_id))
    if data.after != (before and before.id):
        raise Problem(409, "said_already", "Declaration changed. Reload before saving.")
    earlier = {source["supplier_id"] for source in before.evidence} if before else set()
    suppliers = {source.supplier_id for source in data.sources if source.supplier_id} - earlier  # one that was switched off since may stay
    if Supplier.objects.filter(pk__in=suppliers, is_active=True).count() < len(suppliers):
        raise Problem(422, "check_fields", "Choose suppliers that are still in the list.")
    if any(source.evidence_date > timezone.localdate() for source in data.sources):
        raise Problem(422, "check_fields", "Evidence date cannot be in the future", {"evidence_date": "Evidence date cannot be in the future"})
    says = {}
    for code in known.codes:
        words = [source.says.get(code) for source in data.sources]
        if word := next((word for word in ("contains", "may", None, "no") if word in words), None):
            says[code] = word
    Statement.objects.create(
        **{kind: thing}, name=str(thing)[:180], says=says, scope=data.scope, sources=[source.model_dump(mode="json") for source in data.sources],
        holds_until=min((source.valid_until for source in data.sources if source.valid_until), default=None),
        basis=known.basis(kind, thing_id), by=request.user,
    )  # fmt: skip
    refresh()
    named = {word: ", ".join(name_of(code) for code, said in says.items() if said == word) for word in ("contains", "may", "no")}
    record(
        request,
        "allergens_declared",
        subject=thing,
        source="; ".join(source.reference for source in data.sources)[:300],
        **{k: v for k, v in named.items() if v},
    )
    return read_allergens(request, kind, thing_id)


class ConfirmIn(Schema):
    looked: Literal[True]  # the person says so themselves
    seen: Limited(20)  # what was on their screen
    look_again: AwareDatetime | None = None


@router.post("/allergens/statements/{int:statement_id}/confirm", auth=CONFIRMS)
@transaction.atomic
def confirm_allergens(request, statement_id: int, data: ConfirmIn):
    lock()
    statement, known = get_object_or_404(Statement, pk=statement_id), Known()
    kind = next((kind for kind in KINDS if getattr(statement, f"{kind}_id")), None)
    thing_id = kind and getattr(statement, f"{kind}_id")
    if not known.codes or not kind or known.said[kind, thing_id].id != statement.id or known.seen(kind, thing_id) != data.seen:
        raise Problem(409, "said_again", "Declaration or composition changed. Reload and inspect it again.")
    if data.look_again and data.look_again <= known.now:
        raise Problem(422, "check_fields", "Next review must be in the future", {"look_again": "Next review must be in the future"})
    review = Confirmation(statement=statement, basis=known.basis(kind, thing_id), look_again=data.look_again, by=request.user)
    review.is_complete = known.look(kind, thing_id, review)["complete"]
    review.save()
    refresh()  # a confirmed version can take back what an older one warned of
    record(
        request,
        "allergens_confirmed",
        subject=statement.name,
        **({"look_again": f"{timezone.localtime(data.look_again):%d %b %Y, %H:%M}"} if data.look_again else {}),
    )
    return read_allergens(request, kind, thing_id)


# ---------------------------------------------------------------- the restaurant's list


class AllergenIn(Schema):
    code: Limited(64, 1)
    name: Limited(120, 1)


class ListIn(Schema):
    enabled: bool
    allergens: list[AllergenIn] = Field(max_length=100)
    source: Limited(2000) = ""
    version: Limited(16)  # what was on the screen


@router.put("/allergens/list", auth=DECLARES)
@transaction.atomic
def save_allergen_list(request, data: ListIn):
    """While it is switched off nothing is written down and nobody sees anything about allergens. What was said is kept."""
    lock()
    restaurant = Restaurant.objects.select_for_update().get()
    if data.version != version_of(restaurant):
        raise Problem(409, "list_changed", "The allergen list changed. Reload before saving.")
    codes = [one.code for one in data.allergens]
    if len(set(codes)) < len(codes):
        raise Problem(422, "check_fields", "Allergen codes must be unique")
    if any(code not in restaurant.allergens and not re.fullmatch(r"[a-z][a-z0-9_-]*", code) for code in codes):
        raise Problem(422, "check_fields", "Use a lowercase code starting with a letter (up to 64 letters, numbers, hyphens or underscores).")
    if data.enabled and not codes:
        raise Problem(422, "check_fields", "Select at least one allergen before enabling declarations")
    before, was_on = restaurant.allergens, restaurant.allergens_on
    restaurant.allergens_on, restaurant.allergens, restaurant.allergen_source = data.enabled, codes, data.source
    restaurant.allergen_names = {one.code: one.name for one in data.allergens if ALLERGENS.get(one.code) != one.name}
    restaurant.save(update_fields=["allergens_on", "allergens", "allergen_names", "allergen_source"])
    refresh()
    record(
        request, "allergen_list_changed", subject=(restaurant.allergen_source[:180] or "The list") if data.enabled else "Switched off",
        **{word: ", ".join(name_of(code) for code in found) for word, found in (
            ("added", [code for code in codes if code not in before or not was_on]), ("taken_out", [code for code in before if code not in codes])
        ) if found},
    )  # fmt: skip
    return list_allergens(request)
