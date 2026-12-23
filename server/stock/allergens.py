"""Allergens: what the kitchen says about each ingredient, dish and option, and what that adds up to on the menu.

Nothing is guessed. What nobody said is unknown, and unknown never becomes "free of". A statement is never changed: a new one takes
its place and the old ones stay to be read. A person who looked at where it comes from confirms it; the app never does.
"""

from django.db import connection

from restaurant.models import Restaurant
from service.models import Dish, Option

from .models import Confirmation, Item, Recipe, Statement

KINDS = ("item", "dish", "option")
LOCK = 8420311


def lock():
    """One change at a time, taken before any row. Two at once would each write a dish without what the other one knows."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s, 0)", [LOCK])


class Known:
    """Everything said about allergens that counts today."""

    def __init__(self):
        restaurant = Restaurant.current()
        self.codes, self.today = restaurant.allergens, restaurant.day_of()
        self.items = {item.id: item for item in Item.objects.all()}
        self.names = dict(Option.objects.values_list("id", "name"))
        self.made_of = {}
        for recipe in Recipe.objects.exclude(way=Recipe.Way.NONE).prefetch_related("lines"):
            kind = next(kind for kind in KINDS if getattr(recipe, f"{kind}_id"))
            self.made_of[kind, getattr(recipe, f"{kind}_id")] = sorted(line.item_id for line in recipe.lines.all())
        things = ("item_id", "dish_id", "option_id")
        latest = Statement.objects.order_by(*things, "-id").distinct(*things)
        self.said = {(kind, getattr(s, f"{kind}_id")): s for s in latest for kind in KINDS if getattr(s, f"{kind}_id")}
        self.confirmed = {c.statement_id: c for c in Confirmation.objects.order_by("statement_id", "-id").distinct("statement_id")}
        self.sums = {}

    def uses(self, kind, thing_id):
        return [] if kind == "item" and not self.items[thing_id].is_made else self.made_of.get((kind, thing_id), [])

    def basis(self, kind, thing_id):
        """What a statement is about. When this changes, somebody has to look again."""
        extra = {"supplier": self.items[thing_id].supplier_id} if kind == "item" else {"name": self.names[thing_id]} if kind == "option" else {}
        return {"items": self.uses(kind, thing_id), **extra}

    def state(self, kind, thing_id):
        said = self.said.get((kind, thing_id))
        if not said:
            return "adds_up" if self.uses(kind, thing_id) else "none"
        if said.holds_until and said.holds_until < self.today:
            return "old"
        confirmed = self.confirmed.get(said.id)
        if (confirmed or said).basis != self.basis(kind, thing_id):
            return "changed"
        if not confirmed:
            return "new"
        return "due" if confirmed.look_again and confirmed.look_again <= self.today else "fine"

    def sum(self, kind, thing_id):
        """{allergen: "contains", "may" or "no"} for the whole thing with everything in it. What is missing is unknown."""
        if (kind, thing_id) not in self.sums:
            said, uses = self.said.get((kind, thing_id)), self.uses(kind, thing_id)
            parts = [self.sum("item", item_id) for item_id in uses]  # recipes never go in a circle, see check_circle
            if said or not parts:
                # "Does not contain" counts only while it is confirmed. The others stay, whatever has to be looked at again.
                sure = self.state(kind, thing_id) == "fine"
                parts.append({code: word for code, word in said.says.items() if sure or word != "no"} if said else {})
            total = {}
            for code in self.codes:
                words = [part.get(code) for part in parts]
                word = "contains" if "contains" in words else "may" if "may" in words else None if None in words else "no"
                if word:
                    total[code] = word
            self.sums[kind, thing_id] = total
        return self.sums[kind, thing_id]

    def with_word(self, kind, thing_id, word):
        total = self.sum(kind, thing_id)
        return [code for code in self.codes if total.get(code) == word]


def refresh():
    """Writes what guests read next to each dish and option. Call `lock` first, before any row is locked."""
    known = Known()
    for kind, model in (("dish", Dish), ("option", Option)):
        changed = []
        for thing in model.objects.only("id", "allergens", "may_contain"):
            now = known.with_word(kind, thing.id, "contains"), known.with_word(kind, thing.id, "may")
            if now != (thing.allergens, thing.may_contain):
                thing.allergens, thing.may_contain = now
                changed.append(thing)
        model.objects.bulk_update(changed, ["allergens", "may_contain"])
