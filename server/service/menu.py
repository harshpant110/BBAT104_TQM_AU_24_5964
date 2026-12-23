"""The menu: categories, dishes, prices, options, set meals, courses, stations, photos and allergens."""

import hashlib
import io
import warnings
from contextlib import suppress
from datetime import date, time, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Literal

from django.db import IntegrityError, transaction
from django.db.models import CharField, Max, ProtectedError, Q, Value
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

from .models import ALLERGENS, Category, Course, Dish, FoodType, MealPart, Option, OptionGroup, Photo, Station, Supply

router = Router()


def rate(value):
    return None if value is None else str(value)


def group_dict(group):
    return {
        "id": group.id, "name": group.name, "pick_min": group.pick_min, "pick_max": group.pick_max, "is_shared": group.dish_id is None,
        "options": [{"id": o.id, "name": o.name, "price": o.price, "allergens": o.allergens} for o in group.options.all()],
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
)
FOR_STAFF = ("course_id", "code", "barcode", "is_active")
TO_EDIT = ("served_from", "served_until", "season_from", "season_until", "station_id", "prep_minutes", "cost_price", "hsn", "supply")
PARTS = ("option_groups__options", "shared_groups__options", "parts__dish")
GUEST_PARTS = [f"dishes__{part}" for part in PARTS]


def dish_dict(dish, *, staff=False, full=False):
    data = {field: getattr(dish, field) for field in SHOWN} | {
        "is_available": is_available(dish),
        "returns_at": None if dish.is_available else dish.returns_at,
        "photo": f"/menu/photo/{dish.photo_id}.webp" if dish.photo_id else None,
        "option_groups": [group_dict(group) for group in dish.groups],
        "parts": [
            {
                "dish_id": part.dish_id, "name": part.dish.name, "food_type": part.dish.food_type, "quantity": part.quantity,
                "is_available": part.dish.is_available, "allergens": part.dish.allergens,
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
    }
    if full:
        state["stations"] = [{"id": s.id, "name": s.name, "target_minutes": s.target_minutes} for s in Station.objects.filter(is_active=True)]
        shared = OptionGroup.objects.filter(dish=None, is_active=True).prefetch_related("options", "dishes")
        state["groups"] = [{**group_dict(g), "dish_ids": [d.id for d in g.dishes.all() if d.is_active]} for g in shared]
        state["prices_need_owner"] = Restaurant.current().owner_approves_prices
        state["prices_waiting"] = prices_waiting()
    return state


@router.get("/menu", auth=needs("take_orders", "manage_menu"))
def read_menu(request):
    return menu_state()


@router.get("/menu/edit", auth=needs("manage_menu"))
def read_menu_to_edit(request):
    return menu_state(full=True)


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


@router.put("/menu/order", auth=needs("manage_menu"))
@transaction.atomic
def sort_categories(request, data: SortIn):
    return sort(request, Category.objects.filter(is_active=True), data.ids, "categories")


@router.put("/menu/categories/{int:category_id}/order", auth=needs("manage_menu"))
@transaction.atomic
def sort_dishes(request, category_id: int, data: SortIn):
    category = get_object_or_404(Category, pk=category_id, is_active=True)
    return sort(request, category.dishes.filter(is_active=True), data.ids, str(category))


def sort(request, rows, ids, what):
    found = {row.id: row for row in rows.select_for_update()}
    if set(found) != set(ids) or len(ids) != len(found):
        raise Problem(409, "menu_changed", "Someone else changed the menu. Look again and retry.")
    for position, row_id in enumerate(ids, start=1):
        if found[row_id].position != position:
            found[row_id].position = position
            found[row_id].save(update_fields=["position"])
    record(request, "menu_sorted", subject=what)
    return menu_state(full=True)


class OptionIn(Schema):
    id: int | None = None  # an option that is already there keeps what the kitchen declared about it
    name: Limited(60, 1)
    price: Paise = 0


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
    supply: Supply = Supply.TAXABLE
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
    dish.course = get_object_or_404(Course, pk=data.course_id, is_active=True) if data.course_id else None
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
    save_groups(dish, data.option_groups)
    if data.shared_group_ids is not None:
        dish.shared_groups.set(OptionGroup.objects.filter(id__in=data.shared_group_ids, dish=None, is_active=True))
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


def save_groups(dish, groups):
    """The dish's own questions. What is still there keeps its id, so declared allergens and recipes stay with it."""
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
        option.name, option.price, option.position = wanted.name, wanted.price, i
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
    id: int | None = None
    name: Limited(40, 1)


class StationIn(CourseIn):
    target_minutes: Annotated[int, Field(ge=1, le=240)] | None = None


class CoursesIn(Schema):
    rows: list[CourseIn] = Field(max_length=20)


class StationsIn(Schema):
    rows: list[StationIn] = Field(max_length=20)


def save_list(request, model, rows, action):
    """The whole list at once: names, their order, and what is gone."""
    if len({row.name.lower() for row in rows}) != len(rows):
        raise Problem(422, "name_taken", "Two of them have the same name.")
    old = {one.id: one for one in model.objects.select_for_update().filter(is_active=True)}
    before = [str(one) for one in old.values()]
    gone = [one for one in old.values() if one.id not in {row.id for row in rows}]
    for one in gone:
        one.is_active = False
        one.save(update_fields=["is_active"])
    # Names move around in one go, so each gets a spare one first.
    model.objects.filter(id__in=[row.id for row in rows if row.id in old]).update(name=Concat(Value("~"), Cast("id", CharField())))
    for position, row in enumerate(rows, start=1):
        one = old.get(row.id) or model()
        for field, value in row.dict(exclude={"id"}).items():
            setattr(one, field, value)
        one.position = position
        one.save()
    Dish.objects.filter(**{f"{model._meta.model_name}__is_active": False}).update(**{model._meta.model_name: None})
    record(request, action, subject=model._meta.verbose_name_plural, names=[", ".join(before), ", ".join(row.name for row in rows)])
    return menu_state(full=True)


@router.put("/menu/courses", auth=needs("manage_menu"))
@transaction.atomic
def change_courses(request, data: CoursesIn):
    return save_list(request, Course, data.rows, "courses_changed")


@router.put("/menu/stations", auth=needs("manage_menu"))
@transaction.atomic
def change_stations(request, data: StationsIn):
    return save_list(request, Station, data.rows, "stations_changed")


class SharedGroupIn(OptionGroupIn):
    dish_ids: list[int] = Field(default=[], max_length=1000)


def save_shared(request, group, data, action):
    check_groups([data])
    if data.pick_min and MealPart.objects.filter(dish__in=data.dish_ids, meal__is_active=True).exists():
        raise Problem(409, "in_a_meal", "One of these dishes is part of a set meal, so this question cannot be required.")
    before = [d.name for d in group.dishes.all()] if group.pk else []
    save_group(group, data)
    group.dishes.set(Dish.objects.filter(id__in=data.dish_ids, is_active=True))
    record(request, action, subject=group.name, dishes=[", ".join(before), ", ".join(d.name for d in group.dishes.all())],
        options=", ".join(f"{o.name} +{o.price / 100:g}" for o in data.options))  # fmt: skip
    return menu_state(full=True)


@router.post("/menu/groups", auth=needs("manage_menu"))
@transaction.atomic
def add_shared_group(request, data: SharedGroupIn):
    return save_shared(request, OptionGroup(), data, "group_added")


def shared_group(group_id):
    return get_object_or_404(OptionGroup.objects.select_for_update(of=("self",)), pk=group_id, dish=None, is_active=True)


@router.put("/menu/groups/{int:group_id}", auth=needs("manage_menu"))
@transaction.atomic
def change_shared_group(request, group_id: int, data: SharedGroupIn):
    return save_shared(request, shared_group(group_id), data, "group_changed")


@router.post("/menu/groups/{int:group_id}/remove", auth=needs("manage_menu"))
@transaction.atomic
def remove_shared_group(request, group_id: int):
    """It leaves every dish. Orders keep their own copy of what was chosen."""
    group = shared_group(group_id)
    group.is_active = False
    group.save(update_fields=["is_active"])
    group.dishes.clear()
    record(request, "group_removed", subject=group.name)
    return menu_state(full=True)


# ---------------------------------------------------------------- photos


PHOTO_LIMIT = 12 * 1024 * 1024


@router.put("/menu/dishes/{int:dish_id}/photo", auth=needs("manage_menu"))
@transaction.atomic
def change_photo(request, dish_id: int):
    dish = dish_to_change(dish_id)
    old, dish.photo = dish.photo_id, keep_photo(read_upload(request))
    dish.save(update_fields=["photo"])
    drop_unused_photo(old)
    record(request, "dish_photo_changed", subject=dish)
    return dish_dict(dish, full=True)


@router.post("/menu/dishes/{int:dish_id}/photo/remove", auth=needs("manage_menu"))
@transaction.atomic
def remove_photo(request, dish_id: int):
    dish = dish_to_change(dish_id)
    old, dish.photo = dish.photo_id, None
    dish.save(update_fields=["photo"])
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


def keep_photo(raw, size=(800, 800), square=True):
    """Draws the picture again as a WebP: this drops hidden data such as the place it was taken."""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            picture = Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"])
            picture = ImageOps.exif_transpose(picture)
            picture = picture.convert("RGBA" if picture.has_transparency_data else "RGB")
            if square:
                picture = ImageOps.fit(picture.convert("RGB"), size)
            else:
                picture.thumbnail(size)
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


@router.put("/dishes/{int:dish_id}/availability", auth=needs("mark_availability"))
@transaction.atomic
def mark_availability(request, dish_id: int, data: AvailabilityIn):
    dish = dish_to_change(dish_id)
    returns_at = timezone.now() + timedelta(minutes=data.minutes) if data.minutes and not data.is_available else None
    if dish.is_available != data.is_available or dish.returns_at != returns_at:
        dish.is_available, dish.returns_at, dish.paused_by = data.is_available, returns_at, None if data.is_available else request.user
        dish.save(update_fields=["is_available", "returns_at", "paused_by"])
        record(request, "dish_available" if data.is_available else "dish_sold_out", subject=dish, **({"minutes": data.minutes} if returns_at else {}))
    return {"id": dish.id, "is_available": dish.is_available, "returns_at": dish.returns_at}


class AllergensIn(Schema):
    dish: list[Literal[tuple(ALLERGENS)]]
    options: dict[int, list[Literal[tuple(ALLERGENS)]]] = {}


@router.get("/allergens", auth=needs("declare_allergens"))
def list_allergens(request):
    """Every dish with what the kitchen has declared about it and about its options."""
    dishes = Dish.objects.filter(is_active=True, category__is_active=True).order_by("category__position", "category_id", "position", "id")
    return {
        "allergens": [{"code": code, "name": name} for code, name in ALLERGENS.items()],
        "dishes": [
            {
                "id": d.id, "name": d.name, "category": d.category.name, "food_type": d.food_type, "allergens": d.allergens,
                "options": [
                    {"id": o.id, "name": o.name, "group": g.name, "allergens": o.allergens} for g in d.groups for o in g.options.all()
                ],
            }
            for d in dishes.select_related("category").prefetch_related(*PARTS)
        ],
    }  # fmt: skip


@router.put("/allergens/{int:dish_id}", auth=needs("declare_allergens"))
@transaction.atomic
def declare_allergens(request, dish_id: int, data: AllergensIn):
    dish = dish_to_change(dish_id)
    options = {o.id: o for o in Option.objects.select_for_update(of=("self",)).filter(Q(group__dish=dish) | Q(group__dishes=dish))}
    if not set(data.options) <= set(options):
        raise Problem(409, "menu_changed", "Someone else changed the menu. Look again and retry.")
    before = [dish.allergens, *(options[i].allergens for i in data.options)]
    dish.allergens = sorted(set(data.dish))
    dish.save(update_fields=["allergens"])
    for option_id, codes in data.options.items():
        options[option_id].allergens = sorted(set(codes))
        options[option_id].save(update_fields=["allergens"])
    after = [dish.allergens, *(options[i].allergens for i in data.options)]
    if before != after:
        named = {options[i].name: ", ".join(options[i].allergens) or "nothing declared" for i in data.options}
        record(
            request,
            "allergens_declared",
            subject=dish,
            contains=", ".join(dish.allergens) or "nothing declared",
            **({"options": named} if named else {}),
        )
    return {"saved": True}
