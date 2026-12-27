"""Units and the sums with them. An amount that does not fit exactly is refused, never rounded away."""

from decimal import ROUND_HALF_UP, Decimal

from people.access import Problem

# unit: (family, how many of the smallest unit)
UNITS = {
    "g": ("weight", 1), "kg": ("weight", 1000), "ml": ("volume", 1), "l": ("volume", 1000),
    "piece": ("count", 1), "dozen": ("count", 12), "pack": ("pack", 1), "box": ("box", 1),
}  # fmt: skip
NAMES = {
    "g": "gram", "kg": "kilogram", "ml": "millilitre", "l": "litre", "piece": "piece", "dozen": "dozen", "pack": "pack", "box": "box",
}  # fmt: skip
WRITTEN = {"gram": "g", "grams": "g", "gm": "g", "gms": "g", "kilogram": "kg", "kilograms": "kg", "kgs": "kg", "kilo": "kg", "litre": "l",
    "liter": "l", "litres": "l", "liters": "l", "ltr": "l", "millilitre": "ml", "millilitres": "ml", "milliliter": "ml", "pieces": "piece",
    "pcs": "piece", "pc": "piece", "nos": "piece", "no": "piece", "each": "piece", "dozens": "dozen", "packs": "pack", "packet": "pack",
    "boxes": "box"}  # fmt: skip
STEP = Decimal("0.001")
MOST = Decimal(10_000_000)


def whole(value):
    return int(Decimal(value).quantize(Decimal(1), ROUND_HALF_UP))


def rounded(value):
    """For amounts that come out of a sum, such as half of a recipe."""
    return Decimal(value).quantize(STEP, ROUND_HALF_UP)


def units_of(item):
    """Every unit an amount of this item can be typed in, with how much of the item's own unit it is."""
    family, own = UNITS[item.unit]
    factors = {unit: Decimal(size) / own for unit, (kind, size) in UNITS.items() if kind == family}
    return factors | {pack["name"]: Decimal(pack["amount"]) if "amount" in pack else 1 / Decimal(pack["per"]) for pack in item.packs}


def to_stock(item, amount, unit, field="lines"):
    """What someone typed, in the item's own unit."""
    unit = unit or item.unit
    factor = units_of(item).get(unit)
    if factor is None:
        raise Problem(422, "wrong_unit", f"{item} is kept in {item.unit}. {unit} does not fit to that.", {field: "Choose another unit."})
    exact = Decimal(amount) * factor
    if any(pack["name"] == unit and "per" in pack for pack in item.packs):  # a third of a kilo to the piece never fits exactly
        exact = rounded(exact) or exact
    if exact != exact.quantize(STEP):
        raise Problem(
            422, "too_small", f"{amount} {unit} of {item} is less than a thousandth of a {item.unit}. Keep it in a smaller unit.", {field: "Too small."}
        )
    if abs(exact) > MOST:
        raise Problem(422, "too_large", f"{amount} {unit} of {item} is too much.", {field: "Check it."})
    return exact.quantize(STEP)


def shown(amount):
    """1.500 as 1.5, and 2.000 as 2."""
    text = f"{Decimal(amount):f}"
    return text.rstrip("0").rstrip(".") if "." in text else text
