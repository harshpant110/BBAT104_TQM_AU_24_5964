"""Recipes: what a dish takes, what that costs, and taking it out of stock when the dish is paid."""

from decimal import Decimal

from django.db import transaction
from django.shortcuts import get_object_or_404

from people.access import Problem
from service.models import Dish, Option, OrderLine

from . import allergens
from .ledger import Book, Kind
from .models import Item, KeptRecipe, Move, Recipe, RecipeLine, Sold
from .units import rounded, to_stock

Way = Recipe.Way


def costs():
    """{item id: paise for one unit}, or None where it is not known. Something made here costs what its recipe says until it was made once."""
    items = {item.id: item for item in Item.objects.all()}
    recipes = {r.item_id: r for r in Recipe.objects.filter(item__isnull=False).prefetch_related("lines")}
    known = {}

    def cost(item_id):
        if item_id not in known:
            item, recipe = items[item_id], recipes.get(item_id)
            known[item_id] = item.cost
            if item.cost is None and recipe:  # recipes never go in a circle, see check_circle
                total = cost_of(recipe.lines.all(), cost)
                known[item_id] = None if total is None else total / recipe.makes
        return known[item_id]

    return {item_id: cost(item_id) for item_id in items}


def cost_of(lines, cost):
    """Paise for these lines, or None when one of them has no cost yet."""
    parts = [(line.amount, cost(line.item_id)) for line in lines]
    return None if any(each is None for _, each in parts) else sum((amount * each for amount, each in parts), Decimal(0))


def check_circle(item, used_ids):
    """A made item may contain other made items, but never itself, however far down."""
    inside = {}
    for made, used in RecipeLine.objects.filter(recipe__item__isnull=False).exclude(recipe__item=item).values_list("recipe__item", "item"):
        inside.setdefault(made, set()).add(used)
    seen, todo = set(), set(used_ids)
    while todo:
        one = todo.pop()
        if one == item.id:
            raise Problem(422, "circle", f"{item} cannot be made of itself.", {"lines": "Goes in a circle."})
        if one not in seen:
            seen.add(one)
            todo |= inside.get(one, set())


FOR = {"dish": Dish, "option": Option, "item": Item}


@transaction.atomic
def save_recipe(kind, thing_id, way, lines, makes=1, note="", name="", by=None):
    """`lines` are (item id, amount, unit). Gives back what it is for and the recipe as it was before. What is made here keeps every version, by name."""
    allergens.lock()
    thing = get_object_or_404(FOR[kind].objects.select_for_update(of=("self",)), pk=thing_id)
    if kind == "item" and (not thing.is_made or way != Way.RECIPE):
        raise Problem(422, "not_made_here", f"{thing} is not marked as made here.")
    if way == Way.NONE and lines or way == Way.ITEM and len(lines) != 1 or way == Way.RECIPE and not lines:
        raise Problem(422, "check_fields", "Check the ingredients.", {"lines": "Choose one item." if way == Way.ITEM else "Add the ingredients."})
    items = {item.id: item for item in Item.objects.filter(pk__in=[line[0] for line in lines], is_active=True)}
    if len(items) != len(lines):
        raise Problem(422, "check_fields", "Each ingredient must be in the list once.", {"lines": "One is there twice, or switched off."})
    if kind == "item":
        check_circle(thing, items)
    recipe = Recipe.objects.filter(**{kind: thing}).first() or Recipe(**{kind: thing})
    before = describe(recipe) if recipe.pk else ""
    recipe.way, recipe.makes, recipe.note = way, makes, note
    recipe.save()
    recipe.lines.all().delete()
    made = [
        RecipeLine(recipe=recipe, item=items[i], amount=to_stock(items[i], amount, unit), typed=amount, typed_unit=unit or items[i].unit)
        for i, amount, unit in lines
    ]
    if any(not line.amount for line in made):
        raise Problem(422, "check_fields", "An amount is missing.", {"lines": "Every amount must be more than 0."})
    RecipeLine.objects.bulk_create(made)
    if kind == "item":
        keep(recipe, name, by)
    allergens.refresh()
    return thing, before, describe(recipe)


USUAL = "Usual"


def keep(recipe, name, by):
    """Puts the recipe in use down as a version of its name, unless it is one already."""
    kept = KeptRecipe.objects.filter(item=recipe.item)
    used = kept.filter(is_used=True).first()
    name = name or (used.name if used else USUAL)
    lines = [{"item_id": line.item_id, "amount": f"{line.typed.normalize():f}", "unit": line.typed_unit} for line in recipe.lines.order_by("item_id")]
    last = kept.filter(name__iexact=name).order_by("-version").first()
    kept.filter(is_used=True).update(is_used=False)
    if last and (last.lines, last.makes, last.note) == (lines, recipe.makes, recipe.note):
        last.is_used, last.is_retired = True, False
        last.save(update_fields=["is_used", "is_retired"])
        return
    KeptRecipe.objects.create(
        item=recipe.item,
        name=last.name if last else name,
        version=last.version + 1 if last else 1,
        makes=recipe.makes,
        note=recipe.note,
        lines=lines,
        is_used=True,
        by=by,
    )


def describe(recipe):
    lines = recipe.lines.select_related("item")
    return recipe.get_way_display() + "".join(f"; {line.item} {line.typed.normalize():f} {line.typed_unit}" for line in lines)


# ---------------------------------------------------------------- selling


@transaction.atomic
def sell(order, by=None):
    """Takes what a paid order used out of stock, once. A shortage never stops a sale."""
    lines = list(order.lines.exclude(status=OrderLine.Status.CANCELLED).select_related("dish", "sold"))
    lines = [line for line in lines if not hasattr(line, "sold")]
    if not lines:
        return
    options = {o["id"] for line in lines for o in line.options if "id" in o}
    recipes = Recipe.objects.prefetch_related("lines")
    by_dish = {r.dish_id: r for r in recipes.filter(dish__in={line.dish_id for line in lines})}
    by_option = {r.option_id: r for r in recipes.filter(option__in=options)}
    used = []  # (order line, {item: amount})
    for line in lines:
        amounts = {}
        # A half portion takes half of the recipe. An option is a whole one, as its price is.
        parts = [(by_dish.get(line.dish_id), line.share * line.quantity)]
        parts += [(by_option.get(o.get("id")), line.quantity) for o in line.options]
        for recipe, times in parts:
            for part in recipe.lines.all() if recipe and recipe.way != Way.NONE else []:
                amounts[part.item_id] = amounts.get(part.item_id, 0) + part.amount * times
        used.append((line, {item_id: rounded(amount) for item_id, amount in amounts.items()}))
    book = Book({item_id for _, amounts in used for item_id in amounts}, by)
    sold = []
    for line, amounts in used:
        cost = Decimal(0)
        for item_id, amount in amounts.items():
            if amount:
                move = book.take(item_id, Kind.SALE, amount, below_zero=True, order_line=line)
                cost = None if cost is None or move.value is None else cost - move.value
        recipe = by_dish.get(line.dish_id)
        tracked = recipe and recipe.way != Way.NONE
        sold.append(Sold(line=line, dish=line.dish, day=book.day, quantity=line.quantity, way=recipe.way if recipe else "", cost=cost if tracked else None))
    book.save()
    Sold.objects.bulk_create(sold)


@transaction.atomic
def came_back(line_id, quantity, why, by):
    """Portions that a guest gave back and that can be used again, such as a closed bottle. A set meal comes back with its dishes."""
    line = get_object_or_404(OrderLine.objects.select_for_update(of=("self",)), pk=line_id)
    ids = [line.id, *line.parts.exclude(status=OrderLine.Status.CANCELLED).values_list("id", flat=True)]
    sold = {row.line_id: row for row in Sold.objects.select_for_update(of=("self",)).filter(line__in=ids).select_related("line").order_by("id")}
    own = sold.get(line.id)
    if not own:
        raise Problem(409, "not_sold", "This dish is not paid yet, so its ingredients are still in stock.")
    left = own.quantity - own.came_back
    if quantity > left:
        raise Problem(409, "too_much", f"Only {left} of these can still come back." if left else "All of these came back already.")
    moves = list(Move.objects.filter(order_line__in=ids, kind=Kind.SALE))
    if not moves:
        raise Problem(409, "not_tracked", f"{line.name} does not use anything from stock.")
    book = Book({move.item_id for move in moves}, by)
    for move in moves:
        # The share of what the sale took. The last one takes the rest, so nothing is lost to rounding.
        size, before = own.quantity, own.came_back
        amount = rounded(-move.amount * (before + quantity) / size) - rounded(-move.amount * before / size)
        if amount:
            book.put(move.item_id, Kind.BACK, amount, place_id=place_of(move, book), why=why, order_line_id=move.order_line_id)
    book.save()
    for row in sold.values():
        row.came_back = row.quantity * (own.came_back + quantity) // own.quantity
    for row in sold.values():
        row.save(update_fields=["came_back"])
    return line


def place_of(move, book):
    """Back to where it was taken from, if that place still exists."""
    from .models import Place

    ids = [place_id for place_id, _ in move.places]
    return Place.objects.filter(pk__in=ids, is_active=True).values_list("id", flat=True).first()
