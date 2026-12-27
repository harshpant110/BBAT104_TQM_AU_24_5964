"""Says and confirms the allergens of everything in the filled example, so that nothing on the allergen screen waits for a review.

It goes the same way as the screens: the Chef writes a new version, the Manager confirms it, and older versions stay to be read.
Whatever warned before still warns. "Does not contain" is said here only about invented food, and each source says that it is one.
"""

from django.db import transaction
from django.test import RequestFactory
from django.utils import timezone

from people.models import Staff
from stock.allergens import KINDS, Known, lock
from stock.allergens_api import ConfirmIn, SaysIn, confirm_allergens, declare_allergens

from .fill import load

SOURCE = "Example data of the demo restaurant, not a real product document"

# Found when every dish was read next to its own description; the older example did not say it.
ALSO = {
    "Chicken Kathi Roll": {"milk": "contains"},  # chicken tikka is marinated in yogurt
    "Sweet Corn Vegetable Soup": {"milk": "may"},
    "Fruit Custard": {"eggs": "may"},
    "Dark chocolate": {"milk": "may", "nuts": "may"},
    "Cooking oil": {"soy": "may"},
}


def names():
    menu, more, stock = load("menu"), load("more"), load("stock")
    options = [option["name"] for choice in menu["choices"] for option in choice["options"]]
    return {
        "item": {row["name"] for row in [*stock["items"], *more["items"]]},
        "dish": {row["name"] for row in [*menu["dishes"], *more["dishes"]]},
        "option": set(options),
    }


@transaction.atomic
def review_allergens(say=lambda text: None):
    """Returns how many things got a new version. What is confirmed and complete already is left alone."""
    lock()
    ours, known, done, count = names(), Known(), set(), 0
    if not known.codes:
        say("Allergens are switched off, so there is nothing to confirm.")
        return 0

    def review(kind, thing_id):
        nonlocal known, count
        if (kind, thing_id) in done:
            return
        done.add((kind, thing_id))
        for part in known.uses(kind, thing_id):  # a dish is sure only when everything in it is
            review(*part)
        name, is_active = known.names[kind, thing_id]
        if not is_active or known.look(kind, thing_id)["complete"]:
            return
        if name not in ours[kind]:
            return say(f"{name} is not from the example. A person has to look at it.")
        said, found = known.said.get((kind, thing_id)), known.look(kind, thing_id)["says"]
        says = {
            code: "contains" if "contains" in words else "may" if "may" in words else "no"
            for code in known.codes
            for words in [(found.get(code), ALSO.get(name, {}).get(code))]
        }
        suppliers = {None}
        if kind == "item":
            suppliers = known.came_from.get(thing_id, set()) | {known.items[thing_id].supplier_id}
        sources = [{"supplier_id": one, "reference": SOURCE, "evidence_date": timezone.localdate(), "says": says} for one in sorted(suppliers - {None})]
        sources = sources or [{"supplier_id": None, "reference": SOURCE, "evidence_date": timezone.localdate(), "says": says}]
        now = declare_allergens(as_("chef"), kind, thing_id, SaysIn(after=said and said.id, scope=f"The whole {name}", sources=sources))
        confirm_allergens(as_("manager"), now["versions"][0]["id"], ConfirmIn(looked=True, seen=now["seen"]))
        known, count = Known(), count + 1

    for kind in KINDS:
        for thing_kind, thing_id in list(known.names):
            if thing_kind == kind:
                review(kind, thing_id)
    return count


def as_(username):
    request = RequestFactory().get("/")
    request.user = Staff.objects.get(username=username)
    return request
