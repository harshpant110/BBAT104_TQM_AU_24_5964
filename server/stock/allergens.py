"""Allergens: what the kitchen says about each ingredient, dish and option, and what that adds up to on the menu.

Nothing is guessed. What nobody said is unknown, and unknown never becomes "free of". A statement is never changed: a new one takes
its place and the old ones stay to be read. A person who looked at where it comes from confirms it; the app never does.
"""

import hashlib
import json

from django.db import connection, transaction
from django.utils import timezone

from restaurant.models import Restaurant
from service.models import Dish, MealPart, Option

from .models import Confirmation, DeliveryLine, Item, Recipe, Statement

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
        self.codes, self.now = restaurant.allergens if restaurant.allergens_on else [], timezone.now()
        self.items = {item.id: item for item in Item.objects.all()}
        dishes, options = Dish.objects.only("name", "is_active"), Option.objects.only("name")
        self.names = {
            **{("item", i.id): (i.name, i.is_active) for i in self.items.values()},
            **{("dish", d.id): (d.name, d.is_active) for d in dishes},
            **{("option", o.id): (o.name, True) for o in options},
        }
        self.made_of = {}
        for recipe in Recipe.objects.exclude(way=Recipe.Way.NONE).prefetch_related("lines"):
            kind = next(kind for kind in KINDS if getattr(recipe, f"{kind}_id"))
            self.made_of[kind, getattr(recipe, f"{kind}_id")] = [("item", item_id) for item_id in sorted(line.item_id for line in recipe.lines.all())]
        for meal_id, dish_id in MealPart.objects.order_by("dish_id").values_list("meal_id", "dish_id"):
            self.made_of["dish", meal_id] = [*self.made_of.get(("dish", meal_id), []), ("dish", dish_id)]
        self.came_from = {}
        for item_id, supplier_id in DeliveryLine.objects.exclude(delivery__supplier=None).values_list("item_id", "delivery__supplier_id").distinct():
            self.came_from.setdefault(item_id, set()).add(supplier_id)
        self.said, self.older = {}, {}  # the newest version of each thing, and all the ones before
        for statement in Statement.objects.order_by("-id"):
            for kind in KINDS:
                if thing_id := getattr(statement, f"{kind}_id"):
                    if self.said.setdefault((kind, thing_id), statement) is not statement:
                        self.older.setdefault((kind, thing_id), []).append(statement)
        self.confirmed = {c.statement_id: c for c in Confirmation.objects.order_by("statement_id", "-id").distinct("statement_id")}
        self.found = {}

    def uses(self, kind, thing_id):
        return [] if kind == "item" and not self.items[thing_id].is_made else self.made_of.get((kind, thing_id), [])

    def basis(self, kind, thing_id):
        """What a statement is about, down to the last ingredient. When this changes, somebody has to look again."""
        extra = {"supplier": self.items[thing_id].supplier_id} if kind == "item" else {"name": self.names[kind, thing_id][0]} if kind == "option" else {}
        uses, inside = self.uses(kind, thing_id), []
        for part in uses:
            said = self.said.get(part)
            confirmed = said and self.confirmed.get(said.id)
            inside.append([*part, said and said.id, confirmed and confirmed.id, self.basis(*part)])
        return {"items": [one for what, one in uses if what == "item"], "list": self.codes, "inside": inside, **extra}

    def seen(self, kind, thing_id):
        """Short for the version, the basis and the review that are on somebody's screen."""
        said = self.said.get((kind, thing_id))
        confirmed = said and self.confirmed.get(said.id)
        words = json.dumps([said and said.id, confirmed and confirmed.id, self.basis(kind, thing_id)], sort_keys=True)
        return hashlib.sha256(words.encode()).hexdigest()[:20]

    def look(self, kind, thing_id, confirming=None):
        """What is known about one thing with everything in it, and what stands in the way of being sure.

        `confirming` is a review that is not written yet: what would it come to? A warning stays until the version that takes it
        back is confirmed and complete; "does not contain" needs every source, a review, and the same of all parts.
        """
        if not confirming and (kind, thing_id) in self.found:
            return self.found[kind, thing_id]
        name, is_active = self.names[kind, thing_id]
        said, parts = self.said.get((kind, thing_id)), [self.look(*part) for part in self.uses(kind, thing_id)]  # never a circle, see check_circle
        sources = said.evidence if said else []
        review = confirming or (said and self.confirmed.get(said.id))
        if review and not confirming:
            now = self.basis(kind, thing_id)
            review = review if all(now.get(key) == value for key, value in review.basis.items()) else None  # an older one kept less
        suppliers = self.came_from.get(thing_id, set()) if kind == "item" else set()
        late = bool(review and review.look_again and review.look_again <= self.now)
        why = [
            word for word, is_so in (
                ("Inactive composition record", not is_active),
                ("No declaration", not said),
                ("Declaration or composition needs review", not review),
                ("Review deadline passed", late),
                ("Source validity deadline passed", said and said.holds_until and said.holds_until <= self.now),
                ("Stock from an undeclared supplier", suppliers - {source["supplier_id"] for source in sources}),
                ("Stock provenance requires explicit source coverage", kind == "item" and not suppliers and not self.items[thing_id].is_made and not review),
                ("Whole-product declaration contradicts a component warning", said and any(
                    said.says.get(code) == "no" and any(part["says"].get(code) in ("contains", "may") for part in parts) for code in self.codes)),
                ("Source declaration has unknown results", any(code not in source["says"] for source in sources for code in self.codes)),
            ) if is_so
        ]  # fmt: skip
        why = list(dict.fromkeys([f"{name}: {word}" for word in why] + [line for part in parts for line in part["why"]]))
        sure = not why and all(part["complete"] for part in parts)
        warned = [said.says if said else {}, *([] if sure else [one.says for one in self.older.get((kind, thing_id), [])]), *(part["says"] for part in parts)]
        says = {}
        for code in self.codes:
            words = [one.get(code) for one in warned]
            word = "contains" if "contains" in words else "may" if "may" in words else "no" if sure and set(words) == {"no"} else None
            if word:
                says[code] = word
        complete = bool(self.codes) and sure and len(says) == len(self.codes)
        kept = getattr(review, "is_complete", None)
        found = {
            "says": says, "why": why, "complete": complete,
            "reviewed": bool(review) and not late and all(part["reviewed"] for part in parts),
            "state": "pending" if not review else "reviewed" if complete and kept is not False else "verify",
            "alternatives": len(sources) > 1 or any(part["alternatives"] for part in parts),
        }  # fmt: skip
        if not confirming:
            self.found[kind, thing_id] = found
        return found

    def with_word(self, kind, thing_id, word):
        says = self.look(kind, thing_id)["says"]
        return [code for code in self.codes if says.get(code) == word]


def refresh():
    """Writes what guests read next to each dish and option. Call `lock` first, before any row is locked."""
    known, count = Known(), 0
    for kind, model in (("dish", Dish), ("option", Option)):
        changed = []
        for thing in model.objects.only("id", "allergens", "may_contain"):
            now = known.with_word(kind, thing.id, "contains"), known.with_word(kind, thing.id, "may")
            if now != (thing.allergens, thing.may_contain):
                thing.allergens, thing.may_contain = now
                changed.append(thing)
        count += model.objects.bulk_update(changed, ["allergens", "may_contain"])
    return count


@transaction.atomic
def keep_watch():
    """A review or a source can run out by itself, which brings back what an older version warned of. Set meals change with their dishes."""
    if not Restaurant.current().allergens_on:
        return 0
    lock()
    return refresh()
