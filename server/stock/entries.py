"""Waste, production, corrections, counts and moves between places: writing them down, posting, undoing and checking."""

from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import NamedTuple

from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people.access import Problem
from people.audit import record
from restaurant.models import Restaurant, next_number
from service.models import Dish

from .ledger import Book
from .ledger import Kind as MoveKind
from .models import Batch, Entry, EntryLine, Item, Move, Place, Recipe
from .units import rounded, shown, to_stock

Kind, Status, Look = Entry.Kind, Entry.Status, Entry.Look
MANAGER_POSTS = (Kind.CORRECTION, Kind.COUNT)  # they change a balance without anything having happened in the kitchen


class Line(NamedTuple):
    """One line as it was typed."""

    item_id: int
    amount: Decimal
    unit: str = ""
    is_made: bool = False
    expected: Decimal | None = None
    rejected: Decimal = Decimal(0)
    share: Decimal | None = None
    place_id: int | None = None
    to_place_id: int | None = None
    batch_id: int | None = None
    batch_number: str = ""
    use_by: object = None


def bad(field, message):
    return Problem(422, "check_fields", message, {field: message})


# ---------------------------------------------------------------- drafts


@transaction.atomic
def write(request, entry, fields, lines):
    """Fills a new entry or a draft. Nothing moves yet."""
    user = request.user
    if entry.pk:
        entry = draft_to_change(user, entry.pk)
    for field, value in fields.items():
        setattr(entry, field, value)
    if entry.kind == Kind.WASTE and entry.dish_id:
        lines = lines_of_dish(entry.dish_id, entry.portions)
    check(entry, lines)
    places = {line.place_id for line in lines} | {line.to_place_id for line in lines} | {entry.place_id}
    if len(places - {None}) != Place.objects.filter(pk__in=places - {None}, is_active=True).count():
        raise bad("place_id", "This place is not there any more.")
    items = {item.id: item for item in Item.objects.filter(pk__in=[line.item_id for line in lines], is_active=True)}
    entry.made_by_id = entry.made_by_id or user.id
    entry.save()
    before = {line.item_id: line for line in entry.lines.all()}
    entry.lines.all().delete()
    made = []
    for line in lines:
        item = items.get(line.item_id)
        if not item:
            raise bad("lines", "One of these items is switched off.")
        if line.batch_id and not Batch.objects.filter(pk=line.batch_id, item=item).exists():
            raise bad("lines", f"This batch of {item} is not there any more.")
        made.append(
            EntryLine(
                entry=entry, item=item, is_made=line.is_made, amount=to_stock(item, line.amount, line.unit), typed=line.amount,
                typed_unit=line.unit or item.unit, expected=to_stock(item, line.expected, line.unit) if line.is_made and line.expected is not None else None,
                rejected=to_stock(item, line.rejected, line.unit), share=line.share, place_id=line.place_id, to_place_id=line.to_place_id,
                batch_id=line.batch_id, batch_number=line.batch_number, use_by=line.use_by,
            )
        )  # fmt: skip
    if entry.kind == Kind.COUNT:
        for line in made:  # an amount that stays was counted when it was first written down
            old = before.get(line.item_id)
            line.counted_at = old.counted_at if old and old.amount == line.amount else timezone.now()
    EntryLine.objects.bulk_create(made)
    if entry.kind == Kind.PRODUCTION:
        expect(entry)
    return entry


def draft_to_change(user, entry_id):
    entry = get_object_or_404(Entry.objects.select_for_update(of=("self",)), pk=entry_id)
    if entry.status != Status.DRAFT:
        raise Problem(409, "posted", "This entry is posted, so it cannot be changed. The Manager can undo it.")
    if entry.made_by_id != user.id and not user.can("manage_stock"):
        raise Problem(403, "not_allowed", "Only the person who wrote this draft and the Manager can change it.")
    return entry


def check(entry, lines):
    kind = entry.kind
    if not lines:
        raise bad("lines", "Add at least one item.")
    if kind == Kind.WASTE:
        if not entry.why:
            raise bad("why", "Choose why.")
        if entry.why == Entry.Why.OTHER and len(entry.note) < 3:
            raise bad("note", "Say what happened.")
    if kind == Kind.CORRECTION and len(entry.note) < 3:
        raise bad("note", "Say why the stock is corrected.")
    if kind == Kind.PRODUCTION:
        if not any(line.is_made for line in lines) or all(line.is_made for line in lines):
            raise bad("lines", "Say what was used and what was made.")
        shares = [line.share for line in lines if line.is_made]
        if any(share is not None for share in shares) and (None in shares or sum(shares) != 100):
            raise bad("lines", "The percentages must make 100.")
    elif any(line.is_made or line.rejected or line.share is not None for line in lines):
        raise bad("lines", "Only production makes something.")
    if any(line.rejected < 0 or line.expected is not None and line.expected < 0 for line in lines):
        raise bad("lines", "Every amount must be 0 or more.")
    if kind != Kind.CORRECTION and any(line.amount < 0 or not line.amount and kind != Kind.COUNT and not line.rejected for line in lines):
        raise bad("lines", "Every amount must be more than 0.")
    if kind == Kind.CORRECTION and any(not line.amount for line in lines):
        raise bad("lines", "Say how much more or less there is.")
    if kind == Kind.MOVE and any(line.place_id == line.to_place_id for line in lines):
        raise bad("lines", "Choose two different places.")
    keys = [line.item_id if kind == Kind.COUNT else (line.item_id, line.place_id, line.batch_id, line.is_made) for line in lines]
    if len(set(keys)) != len(keys):
        raise bad("lines", "One item is in the list twice.")
    if kind == Kind.PRODUCTION and {line.item_id for line in lines if line.is_made} & {line.item_id for line in lines if not line.is_made}:
        raise bad("lines", "Something cannot be used and made at once.")


def lines_of_dish(dish_id, portions):
    """What thrown-away portions of a dish took. Its recipe says so."""
    dish = get_object_or_404(Dish, pk=dish_id)
    recipe = Recipe.objects.filter(dish=dish).exclude(way=Recipe.Way.NONE).prefetch_related("lines").first()
    if not portions:
        raise bad("portions", "Say how many portions.")
    if not recipe:
        raise bad("dish_id", f"{dish} has no recipe yet. Write down the ingredients instead.")
    return [Line(line.item_id, line.amount * portions) for line in recipe.lines.all()]


def expect(entry):
    """Fills in what the recipes say for what was planned."""
    expected = {}
    for line in entry.lines.filter(is_made=True, expected__isnull=False):
        recipe = Recipe.objects.filter(item=line.item_id).prefetch_related("lines").first()
        for part in recipe.lines.all() if recipe else []:
            expected[part.item_id] = expected.get(part.item_id, 0) + part.amount * line.expected / recipe.makes
    for line in entry.lines.filter(is_made=False):
        line.expected = rounded(expected[line.item_id]) if line.item_id in expected else None
        line.save(update_fields=["expected"])


@transaction.atomic
def drop(request, entry_id):
    draft_to_change(request.user, entry_id).delete()


# ---------------------------------------------------------------- posting


@transaction.atomic
def post(request, entry_id):
    """Moves everything at once, or nothing. Posting twice moves it once."""
    user = request.user
    entry = get_object_or_404(Entry.objects.select_for_update(of=("self",)), pk=entry_id)
    if entry.status != Status.DRAFT:
        return entry
    if entry.kind in MANAGER_POSTS and not user.can("manage_stock"):
        raise Problem(403, "manager_posts", "The Manager posts counts and corrections. Yours is saved as a draft.")
    lines = list(entry.lines.select_related("item"))
    if any(not line.item.is_active for line in lines):
        raise Problem(409, "switched_off", "One of these items is switched off.")
    book = Book([line.item_id for line in lines], user)
    for line in lines:
        line.item = book.items[line.item_id]  # the locked one, as it is now
    POST[entry.kind](entry, lines, book)
    for move in book.moves:
        move.entry = entry
    book.save()
    entry.status, entry.day, entry.number = Status.POSTED, book.day, next_number(f"stock-{book.day}")
    entry.posted_by, entry.posted_at = user, timezone.now()
    if entry.kind == Kind.WASTE and not entry.in_batch and not user.can("manage_stock"):
        total = {}
        for line in lines:
            total[line.item] = total.get(line.item, 0) + line.amount
        if any(item.look_above is not None and amount > item.look_above for item, amount in total.items()):
            entry.look = Look.WAITING
    entry.save()
    record(request, "stock_entry_posted", subject=entry, reason=entry.note, items=", ".join(sorted({line.item.name for line in lines}))[:300])
    return entry


def post_waste(entry, lines, book):
    if entry.in_batch:
        return  # what the batch used left the stock with it, so this would take it out twice
    for line in lines:
        book.take(line.item_id, MoveKind.WASTE, line.amount, place_id=line.place_id or entry.place_id, batch_id=line.batch_id, why=entry.get_why_display())


def post_correction(entry, lines, book):
    for line in lines:
        if line.amount > 0:
            book.put(line.item_id, MoveKind.CORRECTION, line.amount, place_id=line.place_id or entry.place_id, batch=line.batch, why=entry.note)
        else:
            book.take(line.item_id, MoveKind.CORRECTION, -line.amount, place_id=line.place_id or entry.place_id, batch_id=line.batch_id, why=entry.note)


def post_move(entry, lines, book):
    for line in lines:
        book.shift(line.item_id, line.amount, line.place_id, line.to_place_id, why=entry.note)


def moved_since(entry, line):
    """What really came and went after this was counted, here or everywhere. Counts, corrections and undone entries only put figures right."""
    moves = Move.objects.filter(item=line.item_id, at__gt=line.counted_at or entry.made_at).exclude(kind__in=[MoveKind.COUNT, MoveKind.CORRECTION, MoveKind.OPENING])
    moves = moves.exclude(entry__kind=Kind.COUNT).exclude(entry__status=Status.UNDONE)
    if not entry.place_id:
        return sum(moves.values_list("amount", flat=True), Decimal(0))
    return sum((Decimal(change) for places in moves.values_list("places", flat=True) for place_id, change in places if place_id == entry.place_id), Decimal(0))


def post_count(entry, lines, book):
    """What was counted is what was there, and what moved since then comes on top. Items that are not in the list stay as they are.

    In a place, what is more than expected comes from what had no place yet, before it counts as found.
    """
    for line in lines:
        item, rows = line.item, book.placed[line.item_id]
        on_hand, placed = item.on_hand, sum((row.amount for row in rows.values()), Decimal(0))
        since = moved_since(entry, line)
        if entry.place_id:
            there = rows[entry.place_id].amount if entry.place_id in rows else Decimal(0)
            loose = max(on_hand, Decimal(0)) - placed
            here = max(line.amount + since, Decimal(0))
            known = min(loose, max(here - there, Decimal(0)))
            if known:
                book.shift(item.id, known, None, entry.place_id, why="Found its place in a count")
            line.expected, right = there - since, placed - there + here + loose - known
        else:
            line.expected, right = on_hand - since, line.amount + since
        line.save(update_fields=["expected"])
        if right > on_hand:
            book.put(item.id, MoveKind.COUNT, right - on_hand, place_id=entry.place_id, why=entry.note)
        elif right < on_hand:
            book.take(item.id, MoveKind.COUNT, on_hand - right, place_id=entry.place_id, below_zero=True, why=entry.note)


def post_production(entry, lines, book):
    restaurant = Restaurant.current()
    used, made = [line for line in lines if not line.is_made], [line for line in lines if line.is_made]
    cost = Decimal(0)
    for line in used:
        move = book.take(line.item_id, MoveKind.USED, line.amount, place_id=line.place_id, batch_id=line.batch_id)
        if move.value is None and restaurant.batch_costs:
            raise Problem(409, "unknown_cost", f"The cost of {line.item} is not known yet. Receive it with a price first.")
        cost = None if cost is None or move.value is None else cost + line.amount * move.cost
    if restaurant.batch_costs:
        extra = {key: int(value) for key, value in entry.costs.items()}
        cost = max(cost + sum(value if key != "recovered" else -value for key, value in extra.items()), Decimal(0))
    else:
        entry.costs = {}
    if len({line.item.unit for line in made}) > 1 and made[0].share is None and cost is not None:
        raise bad("lines", "Say which part of the cost belongs to each product: they are measured in different units.")
    good = sum(line.amount for line in made)
    copies = Recipe.objects.filter(item__in=[line.item_id for line in made]).prefetch_related("lines__item")
    entry.recipe_copy = [
        {"item": line.item.name, "amount": str(line.amount), "unit": line.item.unit, "of": recipe.item.name, "makes": str(recipe.makes)}
        for recipe in copies for line in recipe.lines.all()
    ]  # fmt: skip
    for line in made:
        if not line.amount:
            continue  # all of it was rejected, so nothing comes into stock
        part = Decimal(line.share) / 100 if line.share is not None else line.amount / good
        if not line.use_by and line.item.keeps_days is not None:
            line.use_by = book.day + timedelta(days=line.item.keeps_days)
        line.batch = Batch.objects.create(item=line.item, number=line.batch_number, use_by=line.use_by, came_in=book.day, left=0)
        line.save(update_fields=["use_by", "batch"])
        each = None if cost is None else (cost * part / line.amount).quantize(Decimal("0.0001"), ROUND_HALF_UP)
        book.put(line.item_id, MoveKind.MADE, line.amount, cost=each, place_id=line.place_id or entry.place_id, batch=line.batch)


POST = {
    Kind.WASTE: post_waste, Kind.PRODUCTION: post_production, Kind.CORRECTION: post_correction, Kind.COUNT: post_count, Kind.MOVE: post_move,
}  # fmt: skip


# ---------------------------------------------------------------- afterwards


def posted(entry_id, *kinds):
    entry = get_object_or_404(Entry.objects.select_for_update(of=("self",)), pk=entry_id)
    if entry.status != Status.POSTED or kinds and entry.kind not in kinds:
        raise Problem(409, "not_posted", "This entry is not posted, or it was undone already.")
    return entry


@transaction.atomic
def undo(request, entry_id, why):
    entry = posted(entry_id)
    take_back(entry, request.user, why)
    record(request, "stock_entry_undone", subject=entry, reason=why)
    return entry


def take_back(entry, by, why):
    moves = list(Move.objects.filter(entry=entry).order_by("-id"))
    book = Book([move.item_id for move in moves], by)
    for move in moves:
        book.back_out(move, why=f"Undone: {why}"[:300])
    book.save()
    entry.status, entry.undone_by, entry.undone_at, entry.undone_why = Status.UNDONE, by, timezone.now(), why
    entry.save()


@transaction.atomic
def look_at(request, entry_id, is_fine, note):
    """The Manager's look at a large amount of waste. The stock is gone already; refusing puts it back."""
    entry = posted(entry_id, Kind.WASTE)
    if entry.look != Look.WAITING:
        raise Problem(409, "already_decided", "Someone has looked at this already.")
    if not is_fine and len(note) < 3:
        raise bad("note", "Say why you refuse this.")
    entry.look, entry.looked_by, entry.looked_at, entry.look_note = Look.FINE if is_fine else Look.REFUSED, request.user, timezone.now(), note
    if is_fine:
        entry.save()
    else:
        take_back(entry, request.user, note)
    record(request, "waste_looked_at", subject=entry, reason=note, answer=entry.get_look_display())
    return entry


@transaction.atomic
def check_quality(request, entry_id, quality, grade, note):
    entry = posted(entry_id, Kind.PRODUCTION)
    if quality == Entry.Quality.FAILED and len(note) < 3:
        raise bad("note", "Say what is wrong with it.")
    entry.quality, entry.grade, entry.quality_note, entry.checked_by = quality, grade, note, request.user
    entry.save()
    record(request, "batch_checked", subject=entry, reason=note, result=entry.get_quality_display())
    return entry


def seen_entries(**filters):
    """Entries for a list, newest first. `item` and `place` look at the lines too."""
    found = Entry.objects.select_related("made_by", "posted_by", "undone_by", "looked_by", "checked_by", "place", "dish", "replaces", "replaced_by")
    if text := filters.pop("text", ""):
        found = found.filter(Q(note__icontains=text) | Q(lines__item__name__icontains=text)).distinct()
    if item := filters.pop("item", None):
        found = found.filter(lines__item=item).distinct()
    if place := filters.pop("place", None):
        found = found.filter(Q(place=place) | Q(lines__place=place) | Q(lines__to_place=place)).distinct()
    return found.filter(**filters).prefetch_related("lines__item", "lines__place", "lines__to_place", "lines__batch")


def describe(amount, item):
    return f"{shown(amount)} {item.unit} {item}"
