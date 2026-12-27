"""Stock items, places, moves, recipes, entries and figures."""

from collections import defaultdict
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import Count, F, OuterRef, Q, Subquery, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Query, Router, Schema
from pydantic import Field, model_validator

from money.api import period
from money.bills import before_gst
from people.access import Problem, needs
from people.audit import changes, record
from people.fields import Day, Limited, Paise, Percent, Reason
from restaurant.api import read as read_settings
from restaurant.api import save as save_settings
from restaurant.hours import at
from restaurant.models import Restaurant
from restaurant.sheets import download, every_row
from service import kitchen
from service.api import person
from service.menu import keep_photo, read_upload
from service.models import Dish, Option, Order

from . import buying, entries, items_file, making, reports
from .ledger import note_low
from .models import Entry, Item, KeptRecipe, Move, Place, Purchase, Recipe, RecipeLine, Sold, Supplier
from .recipes import FOR, came_back, cost_of, costs, save_recipe
from .units import UNITS, shown, units_of

router = Router()
PAGE = 50
JOURNAL = 300  # entries of the journal at once: the page sorts them itself
SEE, WRITE, RUN, COOKS = needs("see_stock"), needs("record_stock"), needs("manage_stock"), needs("work_kitchen", "manage_orders")

Qty = Annotated[Decimal, Field(ge=0, le=10_000_000, max_digits=11, decimal_places=3)]
SignedQty = Annotated[Decimal, Field(ge=-10_000_000, le=10_000_000, max_digits=11, decimal_places=3)]
Unit = Limited(30)


def sees_money(user):
    """What things cost is for those who buy and those who see the reports, not for everyone in the kitchen."""
    return user.can("manage_stock") or user.can("see_sales")


# ---------------------------------------------------------------- items


def item_dict(item, user):
    money = {"cost": item.cost, "value": None if item.cost is None else round(max(item.on_hand, Decimal(0)) * item.cost)} if sees_money(user) else {}
    return {
        "id": item.id, "name": item.name, "code": item.code, "unit": item.unit, "packs": item.packs, "group": item.group,
        "units": [{"name": name, "factor": factor} for name, factor in units_of(item).items()],
        "place_id": item.place_id, "supplier_id": item.supplier_id, "lowest": item.lowest, "fill_to": item.fill_to, "look_above": item.look_above,
        "is_made": item.is_made, "keeps_days": item.keeps_days, "is_active": item.is_active, "on_hand": item.on_hand, "is_low": item.low_since is not None, "last_at": getattr(item, "last_at", None), "recipes": getattr(item, "recipes", 0),
        "placed": [{"place_id": row.place_id, "amount": row.amount} for row in item.placed.all() if row.amount], **money,
    }  # fmt: skip


def all_places():
    return [{"id": place.id, "name": place.name} for place in Place.objects.filter(is_active=True)]


@router.get("/stock/items", auth=SEE)
def list_items(request, switched_off: bool = False):
    last = Move.objects.filter(item=OuterRef("pk")).order_by("-id").values("at")[:1]
    found = (
        Item.objects.filter(is_active=not switched_off)
        .prefetch_related("placed")
        .annotate(last_at=Subquery(last), recipes=Count("used_in", filter=Q(used_in__recipe__dish__isnull=False)))
        .order_by("name", "id")
    )
    undecided = Dish.objects.filter(is_active=True, category__is_active=True, is_meal=False, recipe=None).order_by("name").values_list("name", flat=True)
    restaurant = Restaurant.current()
    suppliers = [{"id": s.id, "name": s.name} for s in Supplier.objects.filter(is_active=True)] if request.user.can("manage_stock") else []
    return {
        "items": [item_dict(item, request.user) for item in found], "places": all_places(), "suppliers": suppliers, "built_in_units": list(UNITS),
        "today": restaurant.day_of(), "costs": restaurant.batch_costs, "untracked": list(undecided) if request.user.can("manage_stock") else [], **reports.attention(),
    }  # fmt: skip


class PackIn(Schema):
    """One pack is `amount` of the item's own unit, or `per` of them make one: 1 kg = 5 piece."""

    name: Limited(30, 1)
    amount: Annotated[Decimal, Field(gt=0, le=1_000_000, max_digits=10, decimal_places=3)] | None = None
    per: Annotated[Decimal, Field(gt=0, le=1_000_000, max_digits=10, decimal_places=3)] | None = None

    @model_validator(mode="after")
    def one_way(self):
        if (self.amount is None) == (self.per is None):
            raise ValueError("Say how much is in one.")
        return self


class ItemIn(Schema):
    name: Limited(120, 1)
    code: Limited(30) = ""
    unit: Literal[tuple(UNITS)]
    packs: list[PackIn] = Field(default=[], max_length=10)
    group: Limited(60) = ""
    place_id: int | None = None
    place_name: Limited(60) = ""  # instead of its number; a new name makes a new place
    supplier_id: int | None = None
    lowest: Qty | None = None
    fill_to: Qty | None = None
    look_above: Qty | None = None
    is_made: bool = False
    keeps_days: Annotated[int, Field(ge=0, le=3650)] | None = None
    is_active: bool = True


def save_item(item, values):
    """Checks and saves an item. The file import comes through here too."""
    if values.get("packs") is not None:
        names = [pack["name"].lower() for pack in values["packs"]]
        unit = values.get("unit", item.unit)
        if len(set(names)) != len(names) or any(name in UNITS and UNITS[name][0] == UNITS[unit][0] for name in names):
            raise entries.bad("packs", "Every pack needs a name of its own.")
    if item.pk and values.get("unit", item.unit) != item.unit and (item.moves.exists() or RecipeLine.objects.filter(item=item).exists()):
        raise entries.bad("unit", "This item has a history or is in a recipe, so its unit stays. Add a pack, or make a new item.")
    for field, model in (("place_id", Place), ("supplier_id", Supplier)):
        if values.get(field) and values[field] != getattr(item, field) and not model.objects.filter(pk=values[field], is_active=True).exists():
            raise entries.bad(field, "This is not there any more.")
    for field, value in values.items():
        setattr(item, field, value)
    if item.lowest is not None and item.fill_to is not None and item.fill_to < item.lowest:
        raise entries.bad("fill_to", "This must be more than the lowest amount.")
    if not item.is_made and item.pk and Recipe.objects.filter(item=item).exists():
        raise entries.bad("is_made", "This item has a recipe. Remove the recipe first.")
    note_low(item)
    try:
        with transaction.atomic():
            item.save()
    except IntegrityError as error:
        field = "code" if "item_code_once" in str(error) else "name"
        raise Problem(409, "name_taken", f"Another item already has this {field}.", {field: "Used already."}) from None


def item_values(data):
    values = data.dict()
    values["packs"] = [{key: str(value) for key, value in pack.items() if value is not None} for pack in values["packs"]]
    if name := values.pop("place_name"):
        place = Place.objects.filter(is_active=True, name__iexact=name).first() or Place.objects.create(
            name=name, position=Place.objects.filter(is_active=True).count()
        )
        values["place_id"] = place.id
    return values


LOGGED = ("name", "code", "unit", "packs", "group", "place_id", "supplier_id", "lowest", "fill_to", "look_above", "is_made", "keeps_days", "is_active")


def logged(item):
    return {field: shown(value) if isinstance(value := getattr(item, field), Decimal) else value for field in LOGGED}


@router.post("/stock/items", auth=RUN)
@transaction.atomic
def add_item(request, data: ItemIn):
    item = Item.objects.filter(is_active=False, name__iexact=data.name).first() or Item()  # one that was put away comes back with its history
    save_item(item, item_values(data))
    record(request, "stock_item_added", subject=item)
    return item_dict(item, request.user)


@router.put("/stock/items/{int:item_id}", auth=RUN)
@transaction.atomic
def change_item(request, item_id: int, data: ItemIn):
    item = get_object_or_404(Item.objects.select_for_update(of=("self",)), pk=item_id)
    before = logged(item)
    save_item(item, item_values(data))
    changed = changes(before, logged(item))
    if changed:
        record(request, "stock_item_changed", subject=item, **changed)
    return item_dict(item, request.user)


@router.get("/stock/items/{int:item_id}", auth=SEE)
def read_item(request, item_id: int):
    item = get_object_or_404(Item, pk=item_id)
    batches = [
        {"id": b.id, "number": b.number, "use_by": b.use_by, "came_in": b.came_in, "left": b.left} for b in item.batches.filter(left__gt=0)
    ]  # fmt: skip
    used_in = [
        str(line.recipe.dish or line.recipe.option or line.recipe.item)
        for line in item.used_in.select_related("recipe__dish", "recipe__option", "recipe__item")
    ]
    moves = move_rows(Move.objects.filter(item=item)[:PAGE], request.user)
    return {**item_dict(item, request.user), "batches": batches, "used_in": sorted(used_in), "moves": moves}


class PlaceIn(Schema):
    id: int | None = None
    name: Limited(60, 1)


class PlacesIn(Schema):
    rows: list[PlaceIn] = Field(max_length=60)


@router.put("/stock/places", auth=RUN)
@transaction.atomic
def change_places(request, data: PlacesIn):
    """The whole list at once. A place that still holds something stays."""
    if len({row.name.lower() for row in data.rows}) != len(data.rows):
        raise Problem(422, "name_taken", "Two places have the same name.")
    old = {place.id: place for place in Place.objects.select_for_update().filter(is_active=True)}
    before = [place.name for place in old.values()]
    for place in [place for place in old.values() if place.id not in {row.id for row in data.rows}]:
        if place.placed.filter(amount__gt=0).exists():
            raise Problem(409, "not_empty", f"There is still stock in {place}. Move it first.")
        Item.objects.filter(place=place).update(place=None)
        place.is_active = False
        place.save()
    for i, place in enumerate(old.values()):  # names may swap, so each gets a spare one first
        if place.is_active:
            Place.objects.filter(pk=place.pk).update(name=f"~{i}")
    for position, row in enumerate(data.rows):
        place = old.get(row.id) or Place()
        place.name, place.position = row.name, position
        place.save()
    record(request, "places_changed", names=[", ".join(before), ", ".join(row.name for row in data.rows)])
    return all_places()


# ---------------------------------------------------------------- moves


def move_rows(moves, user):
    moves = list(moves.select_related("item", "by", "entry", "order_line__order__table", "delivery_line__delivery__supplier"))
    names = dict(Place.objects.values_list("id", "name"))
    rows = []
    for m in moves:
        source = {}
        if m.entry_id:
            source = {"text": str(m.entry), "to": f"/inventory/journal?entry={m.entry_id}"}
        elif m.order_line_id:
            source = {"text": f"{m.order_line.order.place}, {m.order_line.name}", "to": f"/orders?see={m.order_line.order_id}"}
        elif m.delivery_line_id:
            source = {
                "text": str(m.delivery_line.delivery),
                "to": f"/inventory/purchase-orders/{m.delivery_line.delivery.purchase_id}"
                if m.delivery_line.delivery.purchase_id and user.can("manage_stock")
                else "",
            }
        rows.append(
            {
                "id": m.id, "at": m.at, "day": m.day, "item_id": m.item_id, "item": m.item.name, "unit": m.item.unit, "kind": m.kind,
                "kind_name": m.get_kind_display(), "amount": m.amount, "balance": m.balance, "why": m.why, "by": m.by.full_name if m.by else "Online",
                "places": [{"name": names[place_id], "amount": change} for place_id, change in m.places], "source": source or None,
                **({"cost": m.cost, "value": m.value} if sees_money(user) else {}),
            }
        )  # fmt: skip
    return rows


def found_moves(item_id, kind, place_id, since, until):
    found = Move.objects.all()
    if since:
        found = found.filter(day__gte=since)
    if until:
        found = found.filter(day__lte=until)
    if item_id:
        found = found.filter(item=item_id)
    if kind:
        found = found.filter(kind=kind)
    if place_id:
        # shortcut: `places` is [[id, "change"], ...] without an index. Add one when a year of moves makes this slow.
        found = found.extra(where=["EXISTS (SELECT 1 FROM jsonb_array_elements(places) AS p WHERE (p->>0)::bigint = %s)"], params=[place_id])
    return found


@router.get("/stock/moves", auth=SEE)
def list_moves(
    request, item_id: int | None = None, kind: Literal["", *Move.Kind.values] = "", place_id: int | None = None, since: Day | None = None,
    until: Day | None = None, page: int = 1,
):  # fmt: skip
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = move_rows(found_moves(item_id, kind, place_id, since, until)[start : start + PAGE + 1], request.user)
    return {"rows": rows[:PAGE], "more": len(rows) > PAGE, "kinds": [{"value": k.value, "name": k.label} for k in Move.Kind], "since": since, "until": until}


# ---------------------------------------------------------------- figures


@router.get("/stock/report", auth=SEE)
def read_report(request, since: Day | None = None, until: Day | None = None):
    since, until = period(since, until)
    rows, waste = reports.stock_report(since, until), reports.waste(since, until)
    if not sees_money(request.user):
        waste = {"items": waste["items"]}
        for row in rows:
            del row["value"]
        for row in waste["items"]:
            del row["cost"], row["is_known"]
    return {"since": since, "until": until, "rows": rows, "waste": waste}


@router.get("/stock/food-cost", auth=needs("manage_stock", "see_sales"))
def read_food_cost(request, since: Day | None = None, until: Day | None = None):
    since, until = period(since, until)
    return {"since": since, "until": until, **reports.food_cost(since, until)}


class EntriesAsked(Schema):
    kind: Literal["", *Entry.Kind.values] = ""
    status: Literal["", "draft", "posted", "undone", "waiting"] = ""
    text: Limited(60) = ""
    why: Literal["", *Entry.Why.values] = ""
    shift: Limited(30) = ""
    item_id: int | None = None
    place_id: int | None = None
    since: Day | None = None
    until: Day | None = None
    is_made: bool | None = None


class MadeAsked(Schema):
    since: Day | None = None
    until: Day | None = None
    item_id: int | None = None
    batch: Limited(60) = ""
    order: Limited(60) = ""
    place_id: int | None = None


def money_shown(user, found):
    """Without the right to see money, every cost is left out."""
    if sees_money(user):
        return found
    if isinstance(found, dict):
        return {key: None if key in making.MONEY else money_shown(user, value) for key, value in found.items()}
    return [money_shown(user, one) for one in found] if isinstance(found, list) else found


@router.get("/stock/made/days", auth=SEE)
def read_made_days(request, asked: Query[MadeAsked]):
    return money_shown(request.user, making.by_day(asked, *period(asked.since, asked.until)))


@router.get("/stock/made/yields", auth=RUN)
def read_yields(request, asked: Query[MadeAsked]):
    return money_shown(request.user, making.yields(asked, *period(asked.since, asked.until)))


@router.get("/stock/made/report", auth=SEE)
def read_made_report(request, asked: Query[MadeAsked], status: Literal["", "draft", "posted", "undone"] = ""):
    return money_shown(request.user, making.report(asked, *period(asked.since, asked.until), status))


@router.get("/stock/made/{what}.csv", auth=RUN)
def download_made(request, what: Literal["days", "yields", *making.SECTIONS], asked: Query[MadeAsked], status: Literal["", "draft", "posted", "undone"] = ""):
    if not sees_money(request.user):
        raise Problem(403, "not_allowed", "You do not have permission to do this.")
    return download(f"production-{what}", {"Production": making.sheet(what, asked, *period(asked.since, asked.until), status)}, "csv")


@router.get("/stock/waste", auth=SEE)
def read_waste(request, asked: Query[EntriesAsked]):
    """What was thrown away: amounts only, by item, by reason and by day."""
    since, until = period(asked.since, asked.until)
    entries_found = found_entries(asked.model_copy(update={"kind": "waste", "since": since, "until": until}))
    return reports.waste_summary([e for e in entries_found if e.status == "posted"], asked)


@router.get("/kitchen/report", auth=COOKS)
def read_kitchen_report(request, since: Day | None = None, until: Day | None = None):
    since, until = period(since, until)
    return {"since": since, "until": until, **kitchen.report(since, until)}


@router.get("/kitchen/home", auth=needs("work_kitchen"))
def read_kitchen_home(request):
    return reports.kitchen_home(with_stock=request.user.can("see_stock"))


@router.get("/kitchen/prep-list", auth=COOKS)
def read_prep_list(request, day: Day | None = None):
    today = Restaurant.current().day_of()
    day = day or today + timedelta(days=1)
    if not today <= day <= today + timedelta(days=21):
        raise Problem(422, "bad_dates", "Choose a day in the next three weeks.", {"day": "In the next three weeks."})
    return reports.prep_list(day)


@router.get("/stock/expiring", auth=SEE)
def read_expiring(request):
    return {"batches": reports.expiring(), "days": Restaurant.current().use_soon_days}


def rupee(paise):
    return None if paise is None else round(Decimal(paise) / 100, 2)


@router.get("/stock/files/{what}.{kind}", auth=RUN)
def download_stock(
    request,
    what: str,
    kind: str,
    since: Day | None = None,
    until: Day | None = None,
    item_id: int | None = None,
    move_kind: str = "",
    place_id: int | None = None,
):
    """The same lists as on the screens, as a spreadsheet."""
    if kind not in ("csv", "xlsx"):
        raise Problem(404, "not_found", "That was not found.")
    since, until = period(since, until)
    if what == "items":
        return download("stock-items", {"Items": items_file.rows()}, kind)
    if what == "empty":
        return download("stock-items-example", {"Items": items_file.example()}, kind)
    if what == "moves":
        rows = move_rows(every_row(found_moves(item_id, move_kind, place_id, since, until)), request.user)
        head = ["When", "Item", "What", "Amount", "Unit", "In stock afterwards", "Cost of one (₹)", "Value (₹)", "Places", "Why", "From", "By"]
        body = [
            [r["at"], r["item"], r["kind_name"], r["amount"], r["unit"], r["balance"], rupee(r["cost"]), rupee(r["value"]),
             ", ".join(f"{p['name']} {p['amount']}" for p in r["places"]), r["why"], (r["source"] or {}).get("text", ""), r["by"]]
            for r in rows
        ]  # fmt: skip
        return download("stock-moves", {"Moves": [head, *body]}, kind)
    if what == "report":
        head = ["Item", "Group", "Unit", "At the start", "Received", "Made", "Used in the kitchen", "Sold", "Wasted", "Corrected", "At the end", "Value (₹)"]
        keys = ("item", "group", "unit", "opening", "received", "made", "used", "sold", "wasted", "corrected", "closing")
        body = [[r[key] for key in keys] + [rupee(r["value"])] for r in reports.stock_report(since, until)]
        return download("stock-report", {"Stock report": [head, *body]}, kind)
    if what == "waste":
        found = reports.waste(since, until)
        sheets = {"By item": [["Item", "Amount", "Unit", "Cost (₹)"], *([r["item"], r["amount"], r["unit"], rupee(r["cost"])] for r in found["items"])]}
        sheets |= {
            title: [["Name", "Cost (₹)"], *([r["name"], rupee(r["cost"])] for r in found[key])]
            for title, key in (("By reason", "reasons"), ("By person", "people"))
        }
        return download("waste", sheets, kind)
    if what == "shopping":
        head = ["Item", "Buy", "Unit", "In stock", "On order", "Lowest", "Supplier", "Last price (₹)", "For one"]
        body = [
            [r["item"], r["buy"], r["unit"], r["on_hand"], r["on_order"], r["lowest"], r["supplier"], rupee(r["last_price"]), r["last_unit"]]
            for r in buying.shopping_list()
        ]
        return download("shopping-list", {"Shopping list": [head, *body]}, kind)
    raise Problem(404, "not_found", "That was not found.")


@router.post("/stock/file", auth=RUN)
def import_items(request, save: bool = False, skip_problems: bool = False):
    return items_file.take_in(request, save, skip_problems)


RULES = needs("manage_stock", "edit_restaurant")


class StockRulesIn(Schema):
    use_soon_days: Annotated[int, Field(ge=0, le=365)]
    price_rise_percent: Percent
    batch_costs: bool


@router.get("/stock/rules", auth=RULES)
def read_rules(request):
    return read_settings(StockRulesIn)


@router.put("/stock/rules", auth=RULES)
def change_rules(request, data: StockRulesIn):
    return save_settings(request, data, "stock_rules_changed")


# ---------------------------------------------------------------- recipes


@router.get("/stock/recipes", auth=SEE)
def list_recipes(request):
    found = reports.recipe_list()
    if not sees_money(request.user):
        for row in [*found["dishes"], *found["options"], *found["made"]]:
            for field in ("cost", "share", "margin", "price"):
                row.pop(field, None)
    return found


@router.get("/stock/recipes/{kind}/{int:thing_id}", auth=SEE)
def read_recipe(request, kind: Literal["dish", "option", "item"], thing_id: int):
    thing = get_object_or_404(FOR[kind], pk=thing_id)
    recipe = Recipe.objects.filter(**{kind: thing}).prefetch_related("lines__item").first()
    lines = recipe.lines.all() if recipe else []
    known = costs().get if sees_money(request.user) else None
    total = cost_of(lines, known) if known and lines else None

    def row(line):
        found = {
            "item_id": line.item_id, "item": line.item.name, "amount": line.typed, "unit": line.typed_unit, "in_stock_unit": line.amount,
            "stock_unit": line.item.unit, "on_hand": line.item.on_hand,
            "stock": "short" if line.item.on_hand < line.amount else "low" if line.item.low_since else "",
        }  # fmt: skip
        if known:
            each = known(line.item_id)
            found["cost"] = None if each is None else round(line.amount * each)
        return found

    return {
        "kind": kind, "id": thing_id, "name": thing.name, "way": recipe.way if recipe else "",
        "note": recipe.note if recipe else "", "about": thing.description if kind == "dish" else "", "category": thing.category.name if kind == "dish" else "",
        "minutes": thing.prep_minutes if kind == "dish" else None,
        "makes": recipe.makes if recipe else Decimal(1), "unit": thing.unit if kind == "item" else "",
        "price": None if not known or kind == "item" else before_gst(thing.price, thing, Restaurant.current()) if kind == "dish" else thing.price, "cost": None if total is None else round(total / recipe.makes, 2),
        "lines": [row(line) for line in lines],
        "kept": [kept_dict(one) for one in KeptRecipe.objects.filter(item=thing_id).select_related("by")] if kind == "item" else [],
    }  # fmt: skip


def kept_dict(one):
    return {
        "id": one.id, "name": one.name, "version": one.version, "makes": one.makes, "note": one.note, "lines": one.lines, "is_retired": one.is_retired,
        "is_used": one.is_used, "by": one.by.full_name if one.by else "", "at": one.at,
    }  # fmt: skip


class RecipeLineIn(Schema):
    item_id: int
    amount: Qty
    unit: Unit = ""


class RecipeIn(Schema):
    way: Literal["none", "recipe", "item"]
    lines: list[RecipeLineIn] = Field(default=[], max_length=80)
    makes: Annotated[Decimal, Field(gt=0, le=1_000_000, max_digits=10, decimal_places=3)] = Decimal(1)
    note: Limited(4000) = ""
    name: Limited(60) = ""  # of something made here: "Big pot". Empty: the one in use


@router.put("/stock/recipes/{kind}/{int:thing_id}", auth=RUN)
def change_recipe(request, kind: Literal["dish", "option", "item"], thing_id: int, data: RecipeIn):
    with transaction.atomic():
        thing, before, after = save_recipe(
            kind,
            thing_id,
            data.way,
            [(line.item_id, line.amount, line.unit) for line in data.lines],
            data.makes if kind == "item" else Decimal(1),
            data.note,
            name=data.name,
            by=request.user,
        )
        if before != after:
            record(request, "recipe_changed", subject=thing, recipe=[before, after])
    return read_recipe(request, kind, thing_id)


@router.get("/stock/recipes/made", auth=WRITE)
def list_made_recipes(request, item_id: int | None = None):
    """The newest version of every way something is made here."""
    found = (
        KeptRecipe.objects.filter(item__is_active=True, **({"item": item_id} if item_id else {}))
        .select_related("item")
        .order_by("item__name", "item_id", "name", "-version")
        .distinct("item__name", "item_id", "name")
    )
    found = list(found)
    items = Item.objects.in_bulk({line["item_id"] for one in found for line in one.lines})
    named = lambda line: {**line, "item": items[line["item_id"]].name}  # noqa: E731
    return [
        {**kept_dict(one), "item_id": one.item_id, "item": one.item.name, "unit": one.item.unit, "lines": [named(line) for line in one.lines]} for one in found
    ]


@router.post("/stock/recipes/kept/{int:kept_id}/use", auth=RUN)
def use_kept(request, kept_id: int):
    """An older version, or another way to make it, is the recipe from now on."""
    kept = get_object_or_404(KeptRecipe, pk=kept_id)
    lines = [RecipeLineIn(**line) for line in kept.lines]
    return change_recipe(request, "item", kept.item_id, RecipeIn(way="recipe", lines=lines, makes=kept.makes, note=kept.note, name=kept.name))


class RetireIn(Schema):
    retired: bool


@router.post("/stock/recipes/kept/{int:kept_id}/retire", auth=RUN)
@transaction.atomic
def retire_kept(request, kept_id: int, data: RetireIn):
    """Every version of a name leaves the lists, or comes back. The one in use stays what the item is made of, for its cost and its allergens."""
    kept = get_object_or_404(KeptRecipe.objects.select_related("item"), pk=kept_id)
    same = KeptRecipe.objects.select_for_update().filter(item=kept.item, name=kept.name)
    same.update(is_retired=data.retired)
    record(
        request,
        "recipe_changed",
        subject=kept.item,
        recipe=[f"{kept.name}: {'in the list' if data.retired else 'retired'}", f"{kept.name}: {'retired' if data.retired else 'in the list'}"],
    )
    return read_recipe(request, "item", kept.item_id)


class NotTrackedIn(Schema):
    dish_ids: list[int] = Field(default=[], max_length=2000)
    option_ids: list[int] = Field(default=[], max_length=2000)


@router.post("/stock/recipes/not-tracked", auth=RUN)
@transaction.atomic
def leave_out(request, data: NotTrackedIn):
    """Several dishes at once that do not touch the stock. Those with a choice made keep it."""
    dishes = Dish.objects.filter(pk__in=data.dish_ids, recipe=None)
    options = Option.objects.filter(pk__in=data.option_ids, recipe=None)
    made = [Recipe(dish=dish, way="none") for dish in dishes] + [Recipe(option=option, way="none") for option in options]
    Recipe.objects.bulk_create(made)
    record(request, "recipe_changed", subject=f"{len(made)} dishes and options", recipe=["", "Not tracked"])
    return list_recipes(request)


# ---------------------------------------------------------------- what came back from a guest


@router.get("/stock/sold/{int:order_id}", auth=needs("give_refunds", "manage_stock"))
def read_sold(request, order_id: int):
    """The paid dishes of an order that used something from stock."""
    order = get_object_or_404(Order, pk=order_id)
    rows = Sold.objects.filter(line__order=order, line__part_of=None).select_related("line").order_by("line_id")
    tracked = set(Move.objects.filter(order_line__order=order, kind="sale").values_list("order_line_id", "order_line__part_of"))
    ids = {one for pair in tracked for one in pair}
    return {"rows": [{"line_id": r.line_id, "name": r.line.name, "quantity": r.quantity, "came_back": r.came_back} for r in rows if r.line_id in ids]}


class CameBackIn(Schema):
    line_id: int
    quantity: Annotated[int, Field(ge=1, le=1000)]
    reason: Reason


@router.post("/stock/came-back", auth=needs("give_refunds", "manage_stock"))
def take_in_again(request, data: CameBackIn):
    with transaction.atomic():
        line = came_back(data.line_id, data.quantity, data.reason, request.user)
        record(request, "goods_came_back", subject=f"{data.quantity} × {line.name}", reason=data.reason)
    return read_sold(request, line.order_id)


# ---------------------------------------------------------------- entries


def entry_dict(entry, user, full=False):
    row = {
        "id": entry.id, "code": entry.code, "kind": entry.kind, "kind_name": entry.get_kind_display(), "status": entry.status, "status_name": entry.get_status_display(),
        "day": entry.day, "number": entry.number, "happened_at": entry.happened_at, "note": entry.note, "remarks": entry.remarks, "shift": entry.shift, "place_id": entry.place_id, "place": str(entry.place or ""),
        "why": entry.why, "why_name": entry.get_why_display() if entry.why else "", "photo": f"/menu/photo/{entry.photo_id}.webp" if entry.photo_id else None,
        "dish_id": entry.dish_id, "dish": str(entry.dish or ""), "in_batch": entry.in_batch, "of_entry": entry.of_entry and {"id": entry.of_entry_id, "code": entry.of_entry.code}, "portions": entry.portions, "look": entry.look, "look_note": entry.look_note,
        "looked_by": person(entry.looked_by), "made_by": person(entry.made_by), "made_at": entry.made_at, "posted_by": person(entry.posted_by),
        "posted_at": entry.posted_at, "undone_by": person(entry.undone_by), "undone_at": entry.undone_at, "undone_why": entry.undone_why,
        "replaces": entry.replaces_id, "replaced_by": entry.replaced_by.id if hasattr(entry, "replaced_by") else None,
        "batch": entry.batch, "recipe_id": entry.recipe_id, "recipe": f"{entry.recipe.name} v{entry.recipe.version}" if entry.recipe else "", "made_on": entry.made_on, "purchase": entry.purchase and {"id": entry.purchase_id, "supplier": entry.purchase.supplier.name},
        "quality": entry.quality, "quality_name": entry.get_quality_display(), "grade": entry.grade, "quality_note": entry.quality_note,
        "checked_by": person(entry.checked_by),
        "can_change": entry.status == "draft" and (entry.made_by_id == user.id or user.can("manage_stock")),
        "lines": [
            {
                "id": line.id, "item_id": line.item_id, "item": line.item.name, "stock_unit": line.item.unit, "is_product": line.item.is_made, "is_made": line.is_made, "amount": line.typed,
                "unit": line.typed_unit, "in_stock_unit": line.amount, "expected": line.expected, "rejected": line.rejected, "share": line.share,
                "place_id": line.place_id, "place": str(line.place or ""), "to_place_id": line.to_place_id, "to_place": str(line.to_place or ""),
                "batch_id": line.batch_id, "batch_number": line.batch.number if line.batch else line.batch_number, "use_by": line.use_by,
                "only_for_id": line.only_for_id, "only_for": str(line.only_for or ""), "why": line.why, "why_name": line.get_why_display() if line.why else "", "note": line.note,
            }
            for line in entry.lines.all()
        ],
    }  # fmt: skip
    if full:
        row["recipe_copy"] = entry.recipe_copy
        if sees_money(user):
            moves = first_moves(entry)
            row["costs"] = entry.costs
            row["cost"] = -sum((m.value or 0 for m in moves if m.amount < 0), Decimal(0))
            row["worth"] = {m.item_id: abs(m.value) for m in moves if m.value is not None}
            row["each"] = [{"item": m.item.name, "unit": m.item.unit, "cost": m.cost} for m in moves if m.kind == "made" and m.amount > 0]
            if user.can("manage_menu"):
                row["sold_as"] = sold_as({m.item_id: m.cost for m in moves if m.kind == "made" and m.amount > 0})
    return row


def first_moves(entry):
    """What it moved when it was posted, without the way back of an entry that was undone."""
    return [move for move in entry.moves.select_related("item").order_by("id") if move.at <= entry.posted_at] if entry.posted_at else []


def sold_as(costs):
    """The dishes that are one of these made items, with what a portion of this batch cost. {item id: cost of one}."""
    lines = RecipeLine.objects.filter(item__in=costs, recipe__way=Recipe.Way.ITEM, recipe__dish__is_active=True).select_related("recipe__dish")
    return [
        {"dish_id": line.recipe.dish_id, "dish": line.recipe.dish.name, "price": line.recipe.dish.price, "cost": costs[line.item_id] and round(costs[line.item_id] * line.amount)}
        for line in lines.order_by("recipe__dish__name")
    ]  # fmt: skip


def one_entry(request, entry_id):
    return entry_dict(get_object_or_404(entries.seen_entries(), pk=entry_id), request.user, full=True)


def found_entries(asked):
    where = {"text": asked.text, "item": asked.item_id, "place": asked.place_id, "why": asked.why}
    where |= {name: value for name, value in (("kind", asked.kind), ("shift__iexact", asked.shift)) if value}
    if asked.status == "waiting":
        where |= {"look": "waiting", "status": "posted"}
    elif asked.status:
        where["status"] = asked.status
    if asked.is_made is not None:
        where["lines__item__is_made"] = asked.is_made
    starts = f"{Restaurant.current().day_starts_at:02d}:00"  # like the working day: what is written after midnight belongs to the evening before
    if asked.since:
        where["happened_at__gte"] = at(asked.since, starts)
    if asked.until:
        where["happened_at__lt"] = at(asked.until + timedelta(days=1), starts)
    return entries.seen_entries(**where)


@router.get("/stock/entries/file.{kind_of_file}", auth=RUN)
def take_entries(request, kind_of_file: Literal["csv", "xlsx"], asked: Query[EntriesAsked]):
    """The journal: one row for every line of every entry that fits."""
    since, until = period(asked.since, asked.until)
    rows = every_row(found_entries(asked.model_copy(update={"since": since, "until": until})))
    worth = {
        (m["entry"], m["item"]): m["sum"]
        for m in Move.objects.filter(entry__in=[e.id for e in rows]).values("entry", "item").order_by().annotate(sum=Sum("value"))
    }
    head = [
        "Happened",
        "Reference",
        "What",
        "State",
        "Item",
        "Amount",
        "Unit",
        "Made here",
        "Value (₹)",
        "Why",
        "Shift",
        "Place",
        "To",
        "Batch",
        "Note",
        "Written by",
        "Posted by",
    ]
    body = [
        [e.happened_at, e.code, e.get_kind_display(), e.get_status_display(), line.item.name, line.amount, line.item.unit, "Yes" if line.is_made else "",
         rupee(worth.get((e.id, line.item_id))), line.get_why_display() or e.get_why_display(), e.shift, str(line.place or e.place or ""), str(line.to_place or ""),
         line.batch.number if line.batch else line.batch_number, e.note, str(e.made_by), str(e.posted_by or "")]
        for e in rows for line in e.lines.all()
    ]  # fmt: skip
    return download("stock-journal", {"Journal": [head, *body]}, kind_of_file)


@router.get("/stock/entries", auth=SEE)
def list_entries(request, asked: Query[EntriesAsked], page: int = 1):
    start = (max(1, min(page, 10_000)) - 1) * JOURNAL
    rows = list(found_entries(asked)[start : start + JOURNAL + 1])
    found = [entry_dict(entry, request.user) for entry in rows[:JOURNAL]]
    if sees_money(request.user):
        worth = defaultdict(Decimal)
        first = Move.objects.filter(entry__in=[e.id for e in rows], at__lte=F("entry__posted_at"), value__isnull=False)
        for entry_id, kind, value in first.values_list("entry", "kind", "value"):
            if kind != Move.Kind.MADE:  # a batch is worth what it used; for the others the sign says more or less
                worth[entry_id] += abs(value) if kind == Move.Kind.USED else value
        for row in found:
            row["value"] = worth.get(row["id"]) if row["kind"] != "move" else None
    return {"rows": found, "more": len(rows) > JOURNAL}


@router.get("/stock/entries/{int:entry_id}", auth=SEE)
def read_entry(request, entry_id: int):
    return one_entry(request, entry_id)


class EntryLineIn(Schema):
    item_id: int
    amount: SignedQty
    unit: Unit = ""
    is_made: bool = False
    expected: Qty | None = None
    rejected: Qty = Decimal(0)
    share: Percent | None = None
    place_id: int | None = None
    to_place_id: int | None = None
    batch_id: int | None = None
    batch_number: Limited(60) = ""
    use_by: Day | None = None
    only_for_id: int | None = None
    why: Literal["", *Entry.Why.values] = ""
    note: Limited(300) = ""


class CostsIn(Schema):
    labour: Paise = 0
    energy: Paise = 0
    packing: Paise = 0
    other: Paise = 0
    recovered: Paise = 0


class EntryIn(Schema):
    key: UUID
    kind: Literal[tuple(Entry.Kind.values)]
    happened_at: datetime | None = None  # with its time zone; empty: now
    note: Limited(500) = ""
    remarks: Limited(1000) = ""
    shift: Limited(30) = ""
    place_id: int | None = None
    why: Literal["", *Entry.Why.values] = ""
    dish_id: int | None = None
    portions: Annotated[int, Field(ge=1, le=1000)] | None = None
    in_batch: bool = False
    of_entry_id: int | None = None
    batch: Limited(60) = ""
    made_on: Day | None = None
    recipe_id: int | None = None
    purchase_id: int | None = None
    costs: CostsIn = CostsIn()
    lines: list[EntryLineIn] = Field(default=[], max_length=200)
    post: bool = False


def write_entry(request, entry, data):
    fields = data.dict(exclude={"key", "lines", "post", "happened_at"})
    if data.happened_at:
        if not data.happened_at.tzinfo or data.happened_at > timezone.now() + timedelta(minutes=5):
            raise entries.bad("happened_at", "This is in the future.")
        fields["happened_at"] = data.happened_at
    if data.purchase_id:
        get_object_or_404(Purchase, pk=data.purchase_id)
    if data.recipe_id:
        get_object_or_404(KeptRecipe, pk=data.recipe_id)
    if data.kind != "waste":
        fields |= {"why": "", "dish_id": None, "portions": None, "in_batch": False, "of_entry_id": None}
    if data.kind != "production":
        fields |= {"batch": "", "made_on": None, "purchase_id": None, "recipe_id": None}
    lines = [entries.Line(**line.dict()) for line in data.lines]
    if data.kind == "waste" and any(line.batch_number or line.use_by for line in lines):
        raise entries.bad("lines", "Choose a batch that is in stock.")
    entry = entries.write(request, entry, fields, lines)
    return entries.post(request, entry.id) if data.post else entry


@router.post("/stock/entries", auth=WRITE)
def add_entry(request, data: EntryIn):
    same = Entry.objects.filter(key=data.key).first()  # a double tap, or a lost answer
    if same:
        return one_entry(request, same.id)
    with transaction.atomic():
        entry = write_entry(request, Entry(key=data.key), data)
    return one_entry(request, entry.id)


@router.put("/stock/entries/{int:entry_id}", auth=WRITE)
def change_entry(request, entry_id: int, data: EntryIn):
    with transaction.atomic():
        entry = get_object_or_404(Entry, pk=entry_id)
        if entry.kind != data.kind:
            raise Problem(409, "other_kind", "This draft is for something else. Write a new one.")
        write_entry(request, entry, data)
    return one_entry(request, entry_id)


@router.post("/stock/entries/{int:entry_id}/post", auth=WRITE)
def post_entry(request, entry_id: int):
    entries.post(request, entry_id)
    return one_entry(request, entry_id)


@router.post("/stock/entries/{int:entry_id}/drop", auth=WRITE)
def drop_entry(request, entry_id: int):
    entries.drop(request, entry_id)
    return {"ok": True}


class UndoIn(Schema):
    reason: Reason
    instead: EntryIn | None = None


@router.post("/stock/entries/{int:entry_id}/undo", auth=RUN)
def undo_entry(request, entry_id: int, data: UndoIn):
    """Takes an entry back. With `instead`, the right one takes its place in the same moment, or nothing changes."""
    with transaction.atomic():
        old = entries.undo(request, entry_id, data.reason)
        if data.instead:
            new = write_entry(request, Entry(key=data.instead.key, replaces=old), data.instead)
            entry_id = new.id
    return one_entry(request, entry_id)


class LookIn(Schema):
    is_fine: bool
    note: Limited(300) = ""


@router.post("/stock/entries/{int:entry_id}/look", auth=RUN)
def look_at_waste(request, entry_id: int, data: LookIn):
    entries.look_at(request, entry_id, data.is_fine, data.note)
    return one_entry(request, entry_id)


class QualityIn(Schema):
    quality: Literal["passed", "failed", "again"]
    grade: Limited(30) = ""
    note: Limited(300) = ""


@router.post("/stock/entries/{int:entry_id}/quality", auth=WRITE)
def check_batch(request, entry_id: int, data: QualityIn):
    entries.check_quality(request, entry_id, data.quality, data.grade, data.note)
    return one_entry(request, entry_id)


@router.put("/stock/entries/{int:entry_id}/photo", auth=WRITE)
def add_photo(request, entry_id: int):
    with transaction.atomic():
        entry = get_object_or_404(Entry.objects.select_for_update(of=("self",)), pk=entry_id, kind="waste")
        if entry.photo_id or entry.made_by_id != request.user.id:
            raise Problem(409, "photo_there", "Only the person who wrote this can add one photo to it.")
        entry.photo = keep_photo(read_upload(request), size=(1200, 1200), square=False)
        entry.save(update_fields=["photo"])
    return one_entry(request, entry_id)
