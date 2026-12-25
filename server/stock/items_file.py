"""Stock items as a file: fill it in, look at what would change, and take it over. An opening amount counts only once."""

from collections import Counter
from decimal import Decimal

from django.db import transaction

from people.access import Problem
from people.audit import record
from restaurant.sheets import is_formula, read_sheet
from service.menu_file import YES_NO, number

from .ledger import Book, Kind
from .models import Item, Move, Place, Supplier
from .units import UNITS, WRITTEN, shown

# field: (heading, how the example is filled in)
COLUMNS = {
    "name": ("Name", "Basmati rice"), "code": ("Code", "RICE01"), "unit": ("Unit", "kg"), "group": ("Group", "Dry goods"), "place": ("Usual place", ""),
    "supplier": ("Usual supplier", ""), "lowest": ("Lowest amount", 10), "fill_to": ("Fill up to", 50), "packs": ("Packs", "bag = 25"),
    "is_made": ("Made here", "No"), "opening": ("Opening amount", 40), "cost": ("Cost of one (₹)", 95),
}  # fmt: skip
HEADINGS = {heading.lower(): field for field, (heading, _) in COLUMNS.items()} | {
    "item": "name", "ingredient": "name", "item name": "name", "uom": "unit", "category": "group", "location": "place", "place": "place",
    "supplier": "supplier", "vendor": "supplier", "minimum": "lowest", "min": "lowest", "reorder level": "lowest", "maximum": "fill_to", "max": "fill_to",
    "quantity": "opening", "qty": "opening", "opening stock": "opening", "stock": "opening", "cost": "cost", "price": "cost", "rate": "cost",
    "cost of one": "cost",
}  # fmt: skip
MOST = {"name": 120, "code": 30, "group": 60, "place": 60, "supplier": 120, "packs": 300}


def example():
    return [[heading for heading, _ in COLUMNS.values()], [value for _, value in COLUMNS.values()]]


def rows():
    made = [[heading for heading, _ in COLUMNS.values()]]
    for i in Item.objects.filter(is_active=True).select_related("place", "supplier"):
        packs = "; ".join(f"{pack['name']} = {shown(pack['amount']) if 'amount' in pack else '1/' + shown(pack['per'])}" for pack in i.packs)
        made.append(
            [i.name, i.code, i.unit, i.group, str(i.place or ""), str(i.supplier or ""), i.lowest, i.fill_to, packs, "Yes" if i.is_made else "No", i.on_hand,
             None if i.cost is None else round(i.cost / 100, 4)]
        )  # fmt: skip
    return made


def understand(field, text):
    if is_formula(text):
        raise ValueError("a cell cannot start with =, +, - or @")
    if field in ("lowest", "fill_to", "opening"):
        return number(text, 10_000_000, 3)
    if field == "cost":
        return number(text, 1_000_000, 4) * 100
    if field == "unit":
        unit = WRITTEN.get(text.lower(), text.lower())
        if unit not in UNITS:
            raise ValueError(f"“{text}” is not a unit: use {', '.join(UNITS)}")
        return unit
    if field == "is_made":
        if text.lower() not in YES_NO:
            raise ValueError(f"“{text}” is not yes or no")
        return YES_NO[text.lower()]
    if len(text) > MOST[field]:
        raise ValueError(f"{COLUMNS[field][0]} is longer than {MOST[field]} letters")
    if field == "packs":
        packs = []
        for part in text.split(";"):
            name, _, amount = part.partition("=")
            turned = amount.strip().startswith("1/")  # "piece = 1/5": five make one of the item's own unit
            size = number(amount.strip().removeprefix("1/"), 1_000_000, 3)
            if not name.strip() or not size:
                raise ValueError("write packs like “bag = 25; box = 12”")
            packs.append({"name": name.strip()[:30], "per" if turned else "amount": str(size)})
        return packs
    return text


@transaction.atomic
def take_in(request, save, skip_problems):
    """Without `save` it only says what would happen, by doing it and taking it back."""
    from .api import save_item

    lines = read_sheet(request, HEADINGS)
    items = list(Item.objects.select_for_update(of=("self",)).filter(is_active=True))
    by_name, by_code = {i.name.lower(): i for i in items}, {i.code.lower(): i for i in items if i.code}
    places = {p.name.lower(): p for p in Place.objects.filter(is_active=True)}
    suppliers = {s.name.lower(): s for s in Supplier.objects.filter(is_active=True)}
    with_history = set(Move.objects.values_list("item", flat=True).distinct())
    found, opening, seen = [], [], set()

    def take(cells):
        values = {field: understand(field, text) for field, text in cells.items() if text}
        name, code = values.get("name", ""), values.get("code", "").lower()
        item = (by_code.get(code) if code else None) or by_name.get(name.lower())
        is_new = item is None
        if is_new:
            missing = [COLUMNS[f][0] for f in ("name", "unit") if f not in values]
            if missing:
                raise ValueError(f"{' and '.join(missing)} missing")
            item = Item()
        elif item.id in seen:
            raise ValueError("this item is in the file twice")
        for field, known in (("place", places), ("supplier", suppliers)):
            if field in values:
                if values[field].lower() not in known:
                    raise ValueError(f"there is no {field} “{values[field]}”")
                values[f"{field}_id"] = known[values.pop(field).lower()].id
        amount, cost = values.pop("opening", None), values.pop("cost", None)
        changed = {field: value for field, value in values.items() if is_new or getattr(item, field) != value}
        old = {field: getattr(item, field) for field in changed}
        try:
            save_item(item, dict(changed))
        except Problem as problem:
            for field, value in old.items():  # a later line may be about the same item
                setattr(item, field, value)
            raise ValueError(str(problem)) from None
        seen.add(item.id)
        by_name[item.name.lower()] = item
        if item.code:
            by_code[item.code.lower()] = item
        said = [COLUMNS.get(f.removesuffix("_id"), (f,))[0] for f in changed] if not is_new else [item.unit]
        if (amount or cost) and item.id not in with_history:
            opening.append((item, amount or Decimal(0), cost))
            said.append(f"opening amount {shown(amount or 0)} {item.unit}")
        elif amount is not None and amount != item.on_hand:
            said.append("its amount stays, because it has a history: count it instead")
        return item, "new" if is_new else "change" if changed or opening and opening[-1][0] is item else "same", ", ".join(said)

    for line, cells in lines:
        point = transaction.savepoint()
        try:
            item, what, text = take(cells)
            transaction.savepoint_commit(point)
            found.append({"line": line, "name": item.name, "what": what, "text": text})
        except ValueError as problem:
            transaction.savepoint_rollback(point)
            found.append({"line": line, "name": cells.get("name", ""), "what": "problem", "text": f"{problem}"[:1].upper() + f"{problem}"[1:]})
    tally = Counter(row["what"] for row in found)
    if save and tally["problem"] and not skip_problems:
        raise Problem(409, "has_problems", "Some lines have problems. Correct them, or choose to skip them.")
    if save:
        book = Book([item.id for item, _, _ in opening], request.user)
        for item, amount, cost in opening:
            if amount:
                book.put(item.id, Kind.OPENING, amount, cost=cost, place_id=item.place_id, why="Opening amount from a file")
            else:
                book.items[item.id].cost = cost
        book.save()
        record(request, "stock_items_imported", new=tally["new"], changed=tally["change"], skipped=tally["problem"])
    else:
        transaction.set_rollback(True)
    return {"rows": found, "new": tally["new"], "changed": tally["change"], "same": tally["same"], "problems": tally["problem"], "saved": save}
