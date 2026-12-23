"""The screens for allergens: what was said, by whom, and what a Manager confirmed. The rules are in stock/allergens.py."""

from typing import Literal

from django.db import transaction
from django.shortcuts import get_object_or_404
from ninja import Router, Schema

from people.access import Problem, needs
from people.audit import record
from people.fields import Day, Limited
from restaurant.models import Restaurant
from service.menu import PARTS
from service.models import ALLERGENS, Dish

from .allergens import KINDS, Known, lock, refresh
from .models import Confirmation, Statement
from .recipes import FOR

router = Router()
DECLARES, CONFIRMS = needs("declare_allergens"), needs("confirm_allergens")
READS = needs("declare_allergens", "confirm_allergens", "edit_restaurant")
Kind = Literal[KINDS]


def name_of(code):
    return ALLERGENS.get(code, code)  # one the restaurant added itself has its name as the code


# ---------------------------------------------------------------- reading


def row(known, kind, thing_id, name, group, food_type=None):
    return {
        "kind": kind, "id": thing_id, "name": name, "group": group, "food_type": food_type, "state": known.state(kind, thing_id),
        "contains": known.with_word(kind, thing_id, "contains"), "may": known.with_word(kind, thing_id, "may"),
        "unknown": known.with_word(kind, thing_id, None),
    }  # fmt: skip


def rows_of(known):
    dishes = Dish.objects.filter(is_active=True, category__is_active=True).order_by("category__position", "category_id", "position", "id")
    dishes = dishes.select_related("category").prefetch_related(*PARTS)
    rows = [row(known, "item", item.id, item.name, item.group) for item in known.items.values() if item.is_active]
    # A set meal is what its dishes are, and they say it themselves.
    rows += [row(known, "dish", dish.id, dish.name, dish.category.name, dish.food_type) for dish in dishes if not dish.is_meal]
    options = {}  # one that many dishes share is there once
    for dish in dishes:
        for group in dish.groups:
            for option in group.options.all():
                options.setdefault(option.id, row(known, "option", option.id, option.name, f"{dish.name}, {group.name}" if group.dish_id else group.name))
    return rows + list(options.values())


@router.get("/allergens", auth=READS)
def list_allergens(request):
    restaurant, known = Restaurant.current(), Known()
    return {
        "list": restaurant.allergens, "source": restaurant.allergen_source, "starting": list(ALLERGENS), "today": known.today,
        "rows": rows_of(known) if known.codes else [],
    }  # fmt: skip


def version_dict(statement):
    return {
        "id": statement.id, "says": statement.says, "source": statement.source, "source_name": statement.get_source_display(), "proof": statement.proof,
        "holds_until": statement.holds_until, "by": statement.by and statement.by.full_name, "at": statement.at,
        "confirmed": [{"by": c.by.full_name, "at": c.at, "look_again": c.look_again} for c in statement.confirmations.all()],
    }  # fmt: skip


@router.get("/allergens/{kind}/{int:thing_id}", auth=READS)
def read_allergens(request, kind: Kind, thing_id: int):
    thing, known = get_object_or_404(FOR[kind], pk=thing_id), Known()
    versions = Statement.objects.filter(**{kind: thing}).order_by("-id").select_related("by").prefetch_related("confirmations__by")
    return {
        **row(known, kind, thing_id, str(thing), "", thing.food_type if kind == "dish" else None),
        "made_of": [row(known, "item", item_id, known.items[item_id].name, "") for item_id in known.uses(kind, thing_id)],
        "versions": [version_dict(statement) for statement in versions],
    }


# ---------------------------------------------------------------- saying and confirming


class SaysIn(Schema):
    after: int | None  # the version that was on the screen
    says: dict[Limited(40, 1), Literal["contains", "may", "no"]]
    source: Literal[tuple(Statement.Source.values)]
    proof: Limited(200) = ""
    holds_until: Day | None = None


@router.post("/allergens/{kind}/{int:thing_id}", auth=DECLARES)
@transaction.atomic
def declare_allergens(request, kind: Kind, thing_id: int, data: SaysIn):
    lock()
    thing, known = get_object_or_404(FOR[kind], pk=thing_id), Known()
    if not set(data.says) <= set(known.codes):
        raise Problem(409, "list_changed", "The list of allergens was changed. Look again and retry.")
    if kind == "dish" and thing.is_meal:
        raise Problem(409, "is_meal", "A set meal is what its dishes are. Say it for each of them.")
    before = known.said.get((kind, thing_id))
    if data.after != (before and before.id):
        raise Problem(409, "said_already", "Someone else wrote this down in the meantime. Look again and retry.")
    if data.holds_until and data.holds_until < known.today:
        raise Problem(422, "check_fields", "Check the marked fields.", {"holds_until": "This day has passed."})
    says = {code: data.says[code] for code in known.codes if code in data.says}
    Statement.objects.create(
        **{kind: thing}, name=str(thing)[:180], says=says, source=data.source, proof=data.proof, holds_until=data.holds_until,
        basis=known.basis(kind, thing_id), by=request.user,
    )  # fmt: skip
    refresh()
    named = {word: ", ".join(name_of(code) for code, said in says.items() if said == word) for word in ("contains", "may", "no")}
    record(request, "allergens_declared", subject=thing, source=Statement.Source(data.source).label, **{k: v for k, v in named.items() if v})
    return read_allergens(request, kind, thing_id)


class ConfirmIn(Schema):
    looked: Literal[True]  # the person says so themselves
    look_again: Day | None = None


@router.post("/allergens/statements/{int:statement_id}/confirm", auth=CONFIRMS)
@transaction.atomic
def confirm_allergens(request, statement_id: int, data: ConfirmIn):
    lock()
    statement, known = get_object_or_404(Statement, pk=statement_id), Known()
    kind = next((kind for kind in KINDS if getattr(statement, f"{kind}_id")), None)
    thing_id = kind and getattr(statement, f"{kind}_id")
    if not kind or known.said[kind, thing_id].id != statement.id:
        raise Problem(409, "said_again", "There is a newer version. Look at that one.")
    if known.state(kind, thing_id) == "old":
        raise Problem(409, "too_old", "This held only until a day that has passed. Write down what is true now.")
    if data.look_again and data.look_again <= known.today:
        raise Problem(422, "check_fields", "Check the marked fields.", {"look_again": "Choose a day after today."})
    Confirmation.objects.create(statement=statement, basis=known.basis(kind, thing_id), look_again=data.look_again, by=request.user)
    record(request, "allergens_confirmed", subject=statement.name, **({"look_again": str(data.look_again)} if data.look_again else {}))
    return read_allergens(request, kind, thing_id)


# ---------------------------------------------------------------- the restaurant's list


class ListIn(Schema):
    allergens: list[Limited(40, 2)]
    source: Limited(200) = ""


@router.put("/allergens/list", auth=CONFIRMS)
@transaction.atomic
def save_allergen_list(request, data: ListIn):
    """Without a list nothing is written down and nobody sees anything about allergens."""
    lock()
    restaurant = Restaurant.objects.select_for_update().get()
    by_name = {name.lower(): code for code, name in ALLERGENS.items()}
    codes = list(dict.fromkeys(code if code in ALLERGENS else by_name.get(code.lower(), code) for code in data.allergens))
    if len(codes) > 40 or len({code.lower() for code in codes}) < len(codes):
        raise Problem(422, "check_fields", "Check the marked fields.", {"allergens": "Each one once, and at most 40."})
    if codes and len(data.source) < 3:
        raise Problem(422, "check_fields", "Check the marked fields.", {"source": "Say where the list comes from."})
    before = restaurant.allergens
    restaurant.allergens, restaurant.allergen_source = codes, data.source if codes else ""
    restaurant.save(update_fields=["allergens", "allergen_source"])
    refresh()
    record(
        request, "allergen_list_changed", subject=restaurant.allergen_source or "Switched off",
        **{word: ", ".join(name_of(code) for code in found) for word, found in (
            ("added", [code for code in codes if code not in before]), ("taken_out", [code for code in before if code not in codes])
        ) if found},
    )  # fmt: skip
    return list_allergens(request)
