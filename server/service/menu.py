"""The menu: categories, dishes, prices, options, set meals, courses, stations and photos."""

import hashlib
import io
import json
import warnings
from contextlib import suppress
from datetime import date, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from django.db import IntegrityError, transaction
from django.db.models import CharField, Max, ProtectedError, Value
from django.db.models.functions import Cast, Concat
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from PIL import Image, ImageOps
from pydantic import Field, StringConstraints, model_validator

from guests.models import SitePhoto
from people.access import Problem, needs
from people.audit import changes, record
from people.fields import Day, GstRate, Limited, Name, Paise
from people.permissions import Role
from restaurant.models import Restaurant
from restaurant.words import rupees

from .models import Category, Course, Dish, FoodType, MealPart, Option, OptionGroup, Photo, Station

router = Router()


def rate(value):
    return None if value is None else str(value)


def group_dict(group):
    return {
        "id": group.id, "name": group.name, "pick_min": group.pick_min, "pick_max": group.pick_max, "is_shared": group.dish_id is None,
        "options": [{"id": o.id, "name": o.name, "price": o.price, "is_usual": o.is_usual, "allergens": o.allergens, "may_contain": o.may_contain} for o in group.options.all()],
    }  # fmt: skip


def is_available(dish):
    """A set meal can be had as long as enough of its dishes can."""
    if not dish.is_available or not dish.is_meal:
        return dish.is_available
    there = [part.dish.is_available and part.dish.is_active for part in dish.parts.all()]
    return all(there) if dish.picks_min is None else any(there) or not dish.picks_min


SHOWN = (
    "id",
    "category_id",
    "name",
    "description",
    "price",
    "half_price",
    "per_kilo",
    "food_type",
    "is_vegan",
    "is_halal",
    "is_gluten_free",
    "spice",
    "calories",
    "is_meal",
    "picks_min",
    "picks_max",
    "allergens",
    "may_contain",
)
FOR_STAFF = ("course_id", "code", "barcode", "is_active")
TO_EDIT = ("served_from", "served_until", "season_from", "season_until", "station_id", "prep_minutes", "cost_price", "hsn", "supply")
PARTS = ("option_groups__options", "shared_groups__options", "parts__dish")
GUEST_PARTS = [f"dishes__{part}" for part in PARTS]


MENU_PHOTOS_FILE = Path(__file__).resolve().parent / "menu_photos.json"


@lru_cache(maxsize=1)
def _menu_photo_data():
    if not MENU_PHOTOS_FILE.exists():
        return {}
    return json.loads(MENU_PHOTOS_FILE.read_text(encoding="utf-8"))


def menu_photo_manifest():
    """Maps static photo slugs to their versioned filenames in service/static/menu/."""
    return {entry["slug"]: entry for entry in _menu_photo_data().get("photos", [])}


menu_photo_manifest.cache_clear = _menu_photo_data.cache_clear


def hero_photo_url():
    """Returns the curated static homepage hero image URL, or None."""
    hero = _menu_photo_data().get("hero")
    filename = hero.get("file") if isinstance(hero, dict) else None
    return f"/static/menu/{filename}" if filename else None


def dish_photo_url(dish, *, thumb=False):
    """Returns a dish's uploaded photo URL, or its static optimized asset URL, or None."""
    if dish.photo_id:
        return f"/menu/photo/{dish.photo_id}.webp"
    if not dish.photo_asset:
        return None
    entry = menu_photo_manifest().get(dish.photo_asset)
    if not entry:
        return None
    filename = entry.get("thumb_file") if thumb else entry.get("file")
    return f"/static/menu/{filename}" if filename else None


def dish_dict(dish, *, staff=False, full=False):
    data = {field: getattr(dish, field) for field in SHOWN} | {
        "is_available": is_available(dish),
        "returns_at": None if dish.is_available else dish.returns_at,
        "photo": dish_photo_url(dish),
        "photo_thumb": dish_photo_url(dish, thumb=True),
        "option_groups": [group_dict(group) for group in dish.groups],
        "parts": [
            {
                "dish_id": part.dish_id, "name": part.dish.name, "food_type": part.dish.food_type, "quantity": part.quantity,
                "is_available": part.dish.is_available, "allergens": part.dish.allergens, "may_contain": part.dish.may_contain,
            }
            for part in dish.parts.all()
        ],
    }  # fmt: skip
    if staff or full:
        data |= {field: getattr(dish, field) for field in FOR_STAFF}
    if full:
        data |= {field: getattr(dish, field) for field in TO_EDIT} | {"gst_rate": rate(dish.gst_rate)}
    return data


def menu_state(full=False):
    dishes = Dish.objects.filter(is_active=True, category__is_active=True).prefetch_related(*PARTS)
    by_category = {}
    for dish in dishes:
        by_category.setdefault(dish.category_id, []).append(dish_dict(dish, staff=True, full=full))
    state = {
        "categories": [
            {"id": c.id, "name": c.name, "dishes": by_category.get(c.id, []), **(category_state(c) if full else {})}
            for c in Category.objects.filter(is_active=True)
            if full or c.id in by_category
        ],
        "courses": [{"id": c.id, "name": c.name} for c in Course.objects.filter(is_active=True)],
        "no_kitchen": Restaurant.current().no_kitchen,
    }
    if full:
        state["stations"] = [{"id": s.id, "name": s.name, "target_minutes": s.target_minutes} for s in Station.objects.filter(is_active=True)]
        shared = OptionGroup.objects.filter(dish=None, is_active=True).prefetch_related("options", "dishes")
        state["groups"] = [{**group_dict(g), "dish_ids": [d.id for d in g.dishes.all() if d.is_active]} for g in shared]
        state["prices_need_owner"] = Restaurant.current().owner_approves_prices
        state["prices_with_gst"] = Restaurant.current().prices_with_gst
        state["prices_waiting"] = prices_waiting()
        state["gst_rate"], state["hsn"] = rate(Restaurant.current().gst_rate), Restaurant.current().hsn
        state["all_courses"] = [{"id": c.id, "name": c.name, "position": c.position, "is_active": c.is_active} for c in Course.objects.all()]
    return state


SEES_MENU = needs("take_orders", "take_payments", "manage_menu", "see_sales")


@router.get("/menu", auth=SEES_MENU)
def read_menu(request):
    return menu_state()


@router.get("/menu/edit", auth=SEES_MENU)
def read_menu_to_edit(request):
    """The whole menu with its tax and stations. What a dish costs is only for those who set the prices."""
    state = menu_state(full=True)
    if not request.user.can("manage_menu"):
        for dish in (dish for category in state["categories"] for dish in category["dishes"]):
            del dish["cost_price"]
    return state


class CategoryIn(Schema):
    name: Limited(80, 2)
    gst_rate: GstRate | None = None
    for_guests: bool = True
    served_from: time | None = None
    served_until: time | None = None

    @model_validator(mode="after")
    def _whole_period(self):
        return whole_periods(self, "served")


def whole_periods(data, *names):
    for name in names:
        start, end = getattr(data, f"{name}_from"), getattr(data, f"{name}_until")
        if (start is None) != (end is None) or (start is not None and start == end and name == "served"):
            raise ValueError("Fill in both the start and the end, or neither.")
    return data


def category_state(category):
    return {
        "name": category.name, "gst_rate": rate(category.gst_rate), "for_guests": category.for_guests,
        "served_from": category.served_from, "served_until": category.served_until,
    }  # fmt: skip


def plain_changes(before, after):
    """For the audit log, which keeps text and numbers."""
    return {k: [str(v) if isinstance(v, time | date) else v for v in pair] for k, pair in changes(before, after).items()}


def save_category(request, category, data, action):
    before = category_state(category)
    for field, value in data.dict().items():
        setattr(category, field, value)
    try:
        with transaction.atomic():
            category.save()
    except IntegrityError:
        raise Problem(409, "name_taken", "There is already a category with this name.", {"name": "Already used."}) from None
    changed = plain_changes(before, category_state(category))
    if changed:
        record(request, action, subject=category, **changed)
    return menu_state(full=True)


@router.post("/menu/categories", auth=needs("manage_menu"))
@transaction.atomic
def add_category(request, data: CategoryIn):
    last = Category.objects.aggregate(last=Max("position"))["last"] or 0
    return save_category(request, Category(position=last + 1), data, "category_added")


@router.put("/menu/categories/{int:category_id}", auth=needs("manage_menu"))
@transaction.atomic
def change_category(request, category_id: int, data: CategoryIn):
    category = get_object_or_404(Category.objects.select_for_update(), pk=category_id, is_active=True)
    return save_category(request, category, data, "category_changed")


@router.post("/menu/categories/{int:category_id}/remove", auth=needs("manage_menu"))
@transaction.atomic
def remove_category(request, category_id: int):
    category = get_object_or_404(Category.objects.select_for_update(), pk=category_id, is_active=True)
    if category.dishes.filter(is_active=True).exists():
        raise Problem(409, "not_empty", "Move or remove the dishes in this category first.")
    category.is_active = False
    category.save(update_fields=["is_active"])
    record(request, "category_removed", subject=category)
    return menu_state(full=True)


class SortIn(Schema):
    ids: list[int] = Field(max_length=500)
    seen: list[int] | None = Field(default=None, max_length=500)  # the order the person started from


@router.put("/menu/order", auth=needs("manage_menu"))
@transaction.atomic
def sort_categories(request, data: SortIn):
    found = {row.id: row for row in Category.objects.filter(is_active=True).select_for_update()}
    if sorted(found) != sorted(data.ids) or data.seen not in (None, list(found)):
        raise Problem(409, "menu_changed", "Someone else changed the categories. Your order was not saved.")
    for position, category_id in enumerate(data.ids, start=1):
        if found[category_id].position != position:
            found[category_id].position = position
            found[category_id].save(update_fields=["position"])
    record(request, "menu_sorted", subject="categories")
    return menu_state(full=True)


class OptionIn(Schema):
    id: int | None = None  # an option that is already there keeps what the kitchen declared about it
    name: Limited(60, 1)
    price: Paise = 0
    is_usual: bool = False


class OptionGroupIn(Schema):
    id: int | None = None
    name: Limited(60, 1)
    pick_min: Annotated[int, Field(ge=0, le=20)] = 0
    pick_max: Annotated[int, Field(ge=1, le=20)] = 1
    options: list[OptionIn] = Field(min_length=1, max_length=30)


class PartIn(Schema):
    dish_id: int
    quantity: Annotated[int, Field(ge=1, le=20)] = 1


def check_dish(dish):
    """What has to fit together, whether it was typed on the screen or came from a file."""
    if dish.is_vegan and dish.food_type != FoodType.VEG:
        raise ValueError("A vegan dish is also vegetarian.")
    if dish.half_price is not None and dish.half_price > dish.price:
        raise ValueError("Half a portion costs more than a whole one.")
    if dish.per_kilo and (dish.half_price is not None or dish.is_meal):
        raise ValueError("A dish sold by weight has no half portions and cannot be a set meal.")


class DishIn(Schema):
    category_id: int
    name: Name
    description: Limited(500) = ""
    price: Paise
    half_price: Paise | None = None
    per_kilo: bool = False
    food_type: FoodType
    gst_rate: GstRate | None = None
    supply: Literal["taxable", "nil", "exempt", "outside"] = "taxable"
    hsn: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^([0-9]{4}|[0-9]{6}|[0-9]{8})?$")] = ""
    option_groups: list[OptionGroupIn] = Field(default=[], max_length=10)
    shared_group_ids: list[int] | None = Field(default=None, max_length=20)  # not sent: they stay as they are
    is_meal: bool = False
    parts: list[PartIn] = Field(default=[], max_length=30)
    picks_min: Annotated[int, Field(ge=0, le=20)] | None = None
    picks_max: Annotated[int, Field(ge=1, le=20)] | None = None
    course_id: int | None = None
    station_id: int | None = None
    is_vegan: bool = False
    is_halal: bool = False
    is_gluten_free: bool = False
    spice: Annotated[int, Field(ge=0, le=3)] = 0
    prep_minutes: Annotated[int, Field(ge=1, le=600)] | None = None
    calories: Annotated[int, Field(ge=0, le=9999)] | None = None
    cost_price: Paise | None = None
    code: Limited(30) = ""
    barcode: Limited(40) = ""
    served_from: time | None = None
    served_until: time | None = None
    season_from: Day | None = None
    season_until: Day | None = None

    @model_validator(mode="after")
    def _fits(self):
        whole_periods(self, "served", "season")
        if self.season_from and self.season_from > self.season_until:
            raise ValueError("The season ends before it starts.")
        check_dish(self)
        if self.is_meal and not self.parts:
            raise ValueError("Choose the dishes of this set meal.")
        if (self.picks_min is None) != (self.picks_max is None) or (self.picks_min is not None and self.picks_min > self.picks_max):
            raise ValueError("Say how many dishes the guest picks: at least and at most.")
        if len({part.dish_id for part in self.parts}) != len(self.parts):
            raise ValueError("A dish is in this set meal twice.")
        return self


def options_as_text(dish):
    return "; ".join(
        f"{g.name} ({g.pick_min}-{g.pick_max}): " + ", ".join(f"{o.name} +{o.price / 100:g}" for o in g.options.all()) for g in dish.groups
    )


PLAIN_FIELDS = (
    "name", "description", "price", "half_price", "per_kilo", "food_type", "gst_rate", "supply", "hsn", "is_meal", "picks_min", "picks_max",
    "is_vegan", "is_halal", "is_gluten_free", "spice", "prep_minutes", "calories", "cost_price", "code", "barcode",
    "served_from", "served_until", "season_from", "season_until",
)  # fmt: skip
IN_RUPEES = ("price", "half_price", "cost_price")


def dish_state(dish):
    """A dish as the audit log writes it down."""
    state = {field: getattr(dish, field) for field in PLAIN_FIELDS}
    state |= {field: state[field] / 100 for field in IN_RUPEES if state[field] is not None}
    return state | {
        "gst_rate": rate(dish.gst_rate), "category": str(dish.category), "options": options_as_text(dish), "course": str(dish.course or ""),
        "station": str(dish.station or ""), "dishes": ", ".join(f"{part.quantity} × {part.dish}" for part in dish.parts.all()),
    }  # fmt: skip


def save_dish(request, dish, data, action):
    before = dish_state(dish) if dish.pk else {}
    asked = later_prices(request, dish, data) if before else None
    check_groups(data.option_groups)
    dish.category = get_object_or_404(Category, pk=data.category_id, is_active=True)
    dish.course = get_object_or_404(Course, pk=data.course_id) if data.course_id else None
    dish.station = get_object_or_404(Station, pk=data.station_id, is_active=True) if data.station_id else None
    for field in PLAIN_FIELDS:
        setattr(dish, field, getattr(data, field))
    if dish.pk and data.is_meal and dish.in_meals.exists():
        raise Problem(409, "in_a_meal", "This dish is part of a set meal, so it cannot be one itself.")
    try:
        with transaction.atomic():
            dish.save()
    except IntegrityError:
        raise Problem(409, "code_taken", "Another dish has this code or barcode.", {"code": "Check it.", "barcode": "Check it."}) from None
    if data.shared_group_ids is not None:
        share_groups(dish, data.shared_group_ids)
    save_groups(dish, data.option_groups)
    save_parts(dish, data.parts if data.is_meal else [])
    dish = Dish.objects.prefetch_related(*PARTS).get(pk=dish.pk)
    after = dish_state(dish)
    changed = plain_changes(before, after) if before else {"price": after["price"], "category": after["category"]}
    if changed:
        record(request, action, subject=dish, **changed)
    return {**dish_dict(dish, full=True), "price_asked": asked}


def check_groups(groups):
    for group in groups:
        if not group.pick_min <= group.pick_max or group.pick_min > len(group.options):
            raise Problem(422, "bad_options", f"“{group.name}” asks for more choices than it has.", {"option_groups": group.name})
        if sum(option.is_usual for option in group.options) > group.pick_max:
            raise Problem(422, "bad_options", f"More answers of “{group.name}” are chosen beforehand than a guest may choose.", {"option_groups": group.name})


def share_groups(dish, ids):
    """The questions this dish has in common with others. One that belonged to a single dish until now is shared from here on."""
    for group in OptionGroup.objects.select_for_update(of=("self",)).filter(id__in=ids, is_active=True, dish__isnull=False).exclude(dish=dish):
        group.dishes.add(group.dish)
        group.dish = None
        group.save(update_fields=["dish"])
    dish.shared_groups.set(OptionGroup.objects.filter(id__in=ids, dish=None, is_active=True))


def save_groups(dish, groups):
    """What is still there keeps its id, so declared allergens and recipes stay with it. A shared question changes for every dish that has it."""
    shared = {group.id: group for group in dish.shared_groups.select_for_update(of=("self",))}
    for group in groups:
        if group.id in shared:
            if group.pick_min and MealPart.objects.filter(dish__shared_groups=group.id, meal__is_active=True).exists():
                raise Problem(409, "in_a_meal", "One of its dishes is part of a set meal, so this question cannot be required.")
            save_group(shared[group.id], group)
    groups = [group for group in groups if group.id not in shared]
    old = {group.id: group for group in dish.option_groups.prefetch_related("options")}
    by_name = {group.name: group for group in old.values()}
    kept = []
    for position, group in enumerate(groups):
        row = old.get(group.id) or by_name.get(group.name) or OptionGroup(dish=dish)
        if row in kept:
            row = OptionGroup(dish=dish)
        kept.append(save_group(row, group, position))
    dish.option_groups.exclude(id__in=[row.id for row in kept]).delete()


def save_group(row, data, position=0):
    row.name, row.pick_min, row.pick_max, row.position = data.name, data.pick_min, data.pick_max, position
    row.save()
    old = {option.id: option for option in row.options.all()}
    by_name = {option.name: option for option in old.values()}
    kept = []
    for i, wanted in enumerate(data.options):
        option = old.get(wanted.id) or by_name.get(wanted.name)
        if option is None or option.id in kept:
            option = Option(group=row)
        option.name, option.price, option.is_usual, option.position = wanted.name, wanted.price, wanted.is_usual, i
        option.save()
        kept.append(option.id)
    row.options.exclude(id__in=kept).delete()
    return row


def save_parts(meal, parts):
    dishes = {dish.id: dish for dish in Dish.objects.filter(id__in=[part.dish_id for part in parts], is_active=True).prefetch_related(*PARTS)}
    for part in parts:
        dish = dishes.get(part.dish_id)
        if not dish or dish.is_meal or dish.per_kilo or dish.id == meal.id:
            raise Problem(422, "bad_part", f"{dish or 'This dish'} cannot be part of a set meal.", {"parts": "Choose another dish."})
        if any(group.pick_min for group in dish.groups):
            raise Problem(
                422, "bad_part", f"{dish} asks the guest a question, so it cannot be part of a set meal.", {"parts": "Choose another dish."}
            )
    meal.parts.exclude(dish__in=dishes).delete()
    for part in parts:
        MealPart.objects.update_or_create(meal=meal, dish=dishes[part.dish_id], defaults={"quantity": part.quantity})


# ---------------------------------------------------------------- prices that wait for the Owner


def prices_waiting():
    """How many price changes the Owner still has to look at."""
    from money.models import Approval

    return Approval.objects.filter(kind="price_change", status="waiting").count()


def later_prices(request, dish, data):
    """When the Owner approves prices, a Manager's new price is only asked for: the dish keeps the old one until then."""
    new = {field: getattr(data, field) for field in ("price", "half_price") if getattr(data, field) != getattr(dish, field)}
    if not new or not needs_owner(request.user):
        return None
    asked = ask_prices(request, {dish.id: new}, f"New price for {dish}: {price_text(dish, new)}", "Price change")
    for field in ("price", "half_price"):
        setattr(data, field, getattr(dish, field))
    return asked


def needs_owner(user):
    return Restaurant.current().owner_approves_prices and user.role != Role.OWNER


def price_text(dish, new):
    names = {"price": "", "half_price": "half "}
    show = lambda value: rupees(value) if value is not None else "none"
    return ", ".join(f"{names[field]}{show(getattr(dish, field))} to {show(value)}" for field, value in new.items())


def ask_prices(request, prices, summary, reason):
    from money.approvals import Kind, ask

    ask(
        request, Kind.PRICE_CHANGE, summary=summary[:300], reason=reason, needs_owner=True, details={"prices": {str(k): v for k, v in prices.items()}}
    )
    return summary


def set_prices(prices):
    """{dish id: {"price": ..., "half_price": ...}}. Dishes that are gone by now are left alone."""
    for dish in Dish.objects.select_for_update(of=("self",)).filter(id__in=prices, is_active=True):
        for field, value in prices[dish.id].items():
            setattr(dish, field, value)
        if dish.half_price is not None:
            dish.half_price = min(dish.half_price, dish.price)
        dish.save(update_fields=["price", "half_price"])


class PriceChangeIn(Schema):
    category_id: int | None = None
    percent: Annotated[Decimal, Field(ge=-90, le=500, max_digits=5, decimal_places=2)]
    whole_rupees: bool = True
    save: bool = False
    seen: dict[int, Paise] = {}  # the new prices the person looked at, by dish


@router.post("/menu/prices", auth=needs("manage_menu"))
@transaction.atomic
def change_prices(request, data: PriceChangeIn):
    """All prices, or those of a category, by a percentage. First it only shows what would change."""
    dishes = Dish.objects.filter(is_active=True, category__is_active=True).select_related("category").order_by("category__position", "position", "id")
    if data.category_id:
        dishes = dishes.filter(category_id=data.category_id)
    step = 100 if data.whole_rupees else 1

    def new_price(old):
        return None if old is None else int((Decimal(old) * (100 + data.percent) / 100 / step).quantize(Decimal(1), ROUND_HALF_UP)) * step

    rows = [(dish, new_price(dish.price), new_price(dish.half_price)) for dish in dishes]
    rows = [(dish, price, half) for dish, price, half in rows if price != dish.price or half != dish.half_price]
    asked = None
    if data.save:
        if data.seen != {dish.id: price for dish, price, _ in rows}:
            raise Problem(409, "menu_changed", "The menu changed while you looked at it. Check the new prices again.")
        prices = {dish.id: {"price": price, "half_price": half} for dish, price, half in rows}
        what = (
            f"{'All prices' if not data.category_id else 'Prices of ' + str(get_object_or_404(Category, pk=data.category_id))} by {data.percent:+f}%"
        )
        if needs_owner(request.user):
            asked = ask_prices(request, prices, f"{what}, {len(rows)} dishes", "Price change")
        else:
            set_prices(prices)
            record(request, "prices_changed", subject=what, dishes=len(rows))
    return {
        "asked": asked,
        "dishes": [
            {"id": d.id, "name": d.name, "category": d.category.name, "price": d.price, "new_price": price, "half_price": d.half_price, "new_half_price": half}
            for d, price, half in rows
        ],
    }  # fmt: skip


# ---------------------------------------------------------------- dishes


@router.post("/menu/dishes", auth=needs("manage_menu"))
@transaction.atomic
def add_dish(request, data: DishIn):
    last = Dish.objects.filter(category_id=data.category_id).aggregate(last=Max("position"))["last"] or 0
    return save_dish(request, Dish(position=last + 1), data, "dish_added")


def dish_to_change(dish_id):
    return get_object_or_404(Dish.objects.select_for_update(of=("self",)), pk=dish_id, is_active=True)


@router.put("/menu/dishes/{int:dish_id}", auth=needs("manage_menu"))
@transaction.atomic
def change_dish(request, dish_id: int, data: DishIn):
    return save_dish(request, dish_to_change(dish_id), data, "dish_changed")


class PriceIn(Schema):
    price: Paise


@router.put("/menu/dishes/{int:dish_id}/price", auth=needs("manage_menu"))
@transaction.atomic
def change_price(request, dish_id: int, data: PriceIn):
    """Only the price, as seen next to what a batch cost."""
    dish = dish_to_change(dish_id)
    old, new = dish.price, {"price": data.price}
    asked = None
    if data.price != old:
        if needs_owner(request.user):
            asked = ask_prices(request, {dish.id: new}, f"New price for {dish}: {price_text(dish, new)}", "Price change")
        else:
            set_prices({dish.id: new})
            record(request, "dish_changed", subject=dish, price=[old, data.price])
    return {"price": old if asked else data.price, "price_asked": asked}


@router.post("/menu/dishes/{int:dish_id}/remove", auth=needs("manage_menu"))
@transaction.atomic
def remove_dish(request, dish_id: int):
    dish = dish_to_change(dish_id)
    meal = dish.in_meals.filter(meal__is_active=True).select_related("meal").first()
    if meal:
        raise Problem(409, "in_a_meal", f"This dish is part of “{meal.meal}”. Take it out there first.")
    dish.is_active = False
    dish.save(update_fields=["is_active"])
    record(request, "dish_removed", subject=dish)
    return {"removed": True}


# ---------------------------------------------------------------- courses, stations and shared questions


class CourseIn(Schema):
    name: Limited(40, 1)
    position: Annotated[int, Field(ge=0, le=10_000)] | None = None  # empty: after all others


def course_taken():
    return Problem(409, "name_taken", "There is already a course with this name.", {"name": "Already used."})


@router.post("/menu/courses", auth=needs("manage_menu"))
@transaction.atomic
def add_course(request, data: CourseIn):
    last = Course.objects.aggregate(last=Max("position"))["last"] or 0
    try:
        with transaction.atomic():
            course = Course.objects.create(name=data.name, position=last + 1 if data.position is None else data.position)
    except IntegrityError:
        raise course_taken() from None
    record(request, "courses_changed", subject=course, names=["", course.name])
    return menu_state(full=True)


class CourseUseIn(Schema):
    is_active: bool


@router.post("/menu/courses/{int:course_id}/use", auth=needs("manage_menu"))
@transaction.atomic
def use_course(request, course_id: int, data: CourseUseIn):
    """A course that is not in use now holds nothing back. Its dishes keep it for later."""
    course = get_object_or_404(Course.objects.select_for_update(), pk=course_id)
    course.is_active = data.is_active
    try:
        with transaction.atomic():
            course.save(update_fields=["is_active"])
    except IntegrityError:
        raise course_taken() from None
    record(request, "courses_changed", subject=course, in_use=[not data.is_active, data.is_active])
    return menu_state(full=True)


@router.post("/menu/courses/{int:course_id}/remove", auth=needs("manage_menu"))
@transaction.atomic
def remove_course(request, course_id: int):
    course = get_object_or_404(Course.objects.select_for_update(), pk=course_id)
    record(request, "courses_changed", subject=course, names=[course.name, ""])
    course.delete()
    return menu_state(full=True)


class StationIn(Schema):
    id: int | None = None
    name: Limited(40, 1)
    target_minutes: Annotated[int, Field(ge=1, le=240)] | None = None


class StationsIn(Schema):
    rows: list[StationIn] = Field(max_length=20)


@router.put("/menu/stations", auth=needs("manage_menu"))
@transaction.atomic
def change_stations(request, data: StationsIn):
    """The whole list at once: names, their order, and what is gone."""
    rows = data.rows
    if len({row.name.lower() for row in rows}) != len(rows):
        raise Problem(422, "name_taken", "Two of them have the same name.")
    old = {one.id: one for one in Station.objects.select_for_update().filter(is_active=True)}
    before = [str(one) for one in old.values()]
    gone = [one for one in old.values() if one.id not in {row.id for row in rows}]
    for one in gone:
        one.is_active = False
        one.save(update_fields=["is_active"])
    # Names move around in one go, so each gets a spare one first.
    Station.objects.filter(id__in=[row.id for row in rows if row.id in old]).update(name=Concat(Value("~"), Cast("id", CharField())))
    for position, row in enumerate(rows, start=1):
        one = old.get(row.id) or Station()
        for field, value in row.dict(exclude={"id"}).items():
            setattr(one, field, value)
        one.position = position
        one.save()
    Dish.objects.filter(station__is_active=False).update(station=None)
    record(request, "stations_changed", subject="stations", names=[", ".join(before), ", ".join(row.name for row in rows)])
    return menu_state(full=True)


# ---------------------------------------------------------------- photos


PHOTO_LIMIT = 12 * 1024 * 1024


@router.put("/menu/dishes/{int:dish_id}/photo", auth=needs("manage_menu"))
@transaction.atomic
def change_photo(request, dish_id: int):
    dish = dish_to_change(dish_id)
    old, dish.photo, dish.photo_asset = dish.photo_id, keep_photo(read_upload(request)), ""
    dish.save(update_fields=["photo", "photo_asset"])
    drop_unused_photo(old)
    record(request, "dish_photo_changed", subject=dish)
    return dish_dict(dish, full=True)


@router.post("/menu/dishes/{int:dish_id}/photo/remove", auth=needs("manage_menu"))
@transaction.atomic
def remove_photo(request, dish_id: int):
    dish = dish_to_change(dish_id)
    old, dish.photo, dish.photo_asset = dish.photo_id, None, ""
    dish.save(update_fields=["photo", "photo_asset"])
    drop_unused_photo(old)
    record(request, "dish_photo_changed", subject=dish)
    return dish_dict(dish, full=True)


def read_upload(request):
    raw = request.read(PHOTO_LIMIT + 1)
    if len(raw) > PHOTO_LIMIT:
        raise Problem(413, "too_big", "This photo is over 12 MB. Choose a smaller one.")
    return raw


def drop_unused_photo(code):
    if code and not Dish.objects.filter(photo_id=code).exists() and not SitePhoto.objects.filter(photo_id=code).exists():
        with suppress(ProtectedError):  # the kitchen used the same photo for a note about waste
            Photo.objects.filter(pk=code).delete()


def keep_photo(raw, size=(800, 800), square=True, least=0):
    """Draws the picture again as a WebP: this drops hidden data such as the place it was taken."""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            picture = Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP", "GIF"])
            if min(picture.size) < least:
                raise Problem(422, "too_small", f"This photo is too small. It needs at least {least} × {least} pixels.")
            picture = ImageOps.exif_transpose(picture)
            picture = picture.convert("RGBA" if picture.has_transparency_data else "RGB")
            if square:
                picture = ImageOps.fit(picture.convert("RGB"), size)
            else:
                picture.thumbnail(size)
    except Problem:
        raise
    except Exception:  # a broken picture can fail in many ways; none of them is our fault
        raise Problem(422, "not_a_photo", "This file is not a photo we can read. Use a JPEG, PNG or WebP.") from None
    out = io.BytesIO()
    picture.save(out, "WEBP", quality=80)
    data = out.getvalue()
    return Photo.objects.get_or_create(code=hashlib.sha256(data).hexdigest(), defaults={"data": data})[0]


@router.get("/dishes", auth=needs("mark_availability"))
def list_dishes(request):
    """The kitchen's list: names only, no prices."""
    return {
        "categories": [
            {
                "id": c.id,
                "name": c.name,
                "dishes": [
                    {
                        "id": d.id,
                        "name": d.name,
                        "food_type": d.food_type,
                        "is_available": d.is_available,
                        "returns_at": None if d.is_available else d.returns_at,
                        "paused_by": d.paused_by.full_name if d.paused_by and not d.is_available else "",
                    }
                    for d in c.dishes.all()
                    if d.is_active
                ],
            }
            for c in Category.objects.filter(is_active=True).prefetch_related("dishes__paused_by")
        ]
    }


class AvailabilityIn(Schema):
    is_available: bool
    minutes: Annotated[int, Field(ge=5, le=24 * 60)] | None = None  # sold out for this long, then back by itself
    until: time | None = None  # or until this time of the day, today or tomorrow


@router.put("/dishes/{int:dish_id}/availability", auth=needs("mark_availability"))
@transaction.atomic
def mark_availability(request, dish_id: int, data: AvailabilityIn):
    dish = dish_to_change(dish_id)
    now, returns_at = timezone.now(), None
    if data.until and not data.is_available:
        returns_at = timezone.make_aware(datetime.combine(timezone.localdate(), data.until))
        returns_at += timedelta(days=returns_at <= now)
    elif data.minutes and not data.is_available:
        returns_at = now + timedelta(minutes=data.minutes)
    if dish.is_available != data.is_available or dish.returns_at != returns_at:
        dish.is_available, dish.returns_at, dish.paused_by = data.is_available, returns_at, None if data.is_available else request.user
        dish.save(update_fields=["is_available", "returns_at", "paused_by"])
        record(request, "dish_available" if data.is_available else "dish_sold_out", subject=dish, **({"until": f"{timezone.localtime(returns_at):%H:%M}"} if returns_at else {}))
    return {"id": dish.id, "is_available": dish.is_available, "returns_at": dish.returns_at}
