"""What was made in the kitchen, batch by batch: by day, against the recipe, and what it cost."""

from collections import defaultdict
from decimal import Decimal

from .entries import seen_entries
from .models import Entry, Move

ZERO = Decimal(0)
MONEY = {"cost", "each", "rate", "materials", "extra", "total", "costs"}
EXTRA = {"labour": "Labour", "energy": "Fuel & utilities", "packing": "Packaging", "other": "Other overhead", "recovered": "Recovered scrap / by-product"}
SECTIONS = ("batches-by-day", "products", "ingredients", "extras", "batches")


def plain(number):
    return None if number is None else round(number, 2)


def vouchers(asked, since, until, status="posted"):
    """Newest first, each with what went in, what came out and what it cost."""
    where = {"kind": Entry.Kind.PRODUCTION, "day__range": (since, until), "place": asked.place_id}
    if status:
        where["status"] = status
    if asked.batch:
        where["text"] = asked.batch
    found = seen_entries(**where)
    if asked.item_id:
        found = found.filter(lines__item=asked.item_id, lines__is_made=True)
    if number := asked.order.upper().removeprefix("PO").strip("- "):
        found = found.filter(purchase=int(number)) if number.isdigit() else found.filter(purchase__supplier__name__icontains=asked.order)
    entries = list(found.order_by("-happened_at", "-id")[:500])  # shortcut: 500 batches in one report, page through them when a kitchen makes more
    first = defaultdict(list)
    for move in Move.objects.filter(entry__in=entries).order_by("id"):
        first[move.entry_id].append(move)
    return [voucher(entry, [m for m in first[entry.id] if entry.posted_at and m.at <= entry.posted_at]) for entry in entries]


def voucher(entry, moves):
    used, made = [m for m in moves if m.kind == Move.Kind.USED], [m for m in moves if m.kind == Move.Kind.MADE]
    is_known = bool(moves) and all(m.value is not None for m in used)
    materials = -sum((m.value for m in used), ZERO) if is_known else None
    extra = [{"name": EXTRA[key], "cost": -int(value) if key == "recovered" else int(value)} for key, value in entry.costs.items() if int(value or 0)]
    more = sum(row["cost"] for row in extra)
    inputs, outputs = [], []
    for line in entry.lines.all():
        row = {"item_id": line.item_id, "item": line.item.name, "unit": line.item.unit, "place": str(line.place or entry.place or "")}
        if line.is_made:
            move = next((m for m in made if m.item_id == line.item_id), None)
            whole = line.amount + line.rejected
            row |= {
                "good": line.amount, "rejected": line.rejected, "planned": line.expected, "yield": plain(100 * line.amount / (line.expected or whole)) if line.expected or whole else None,
                "batch": line.batch.number if line.batch else line.batch_number, "use_by": line.use_by, "cost": plain(move.value) if move else None, "each": move and move.cost,
            }  # fmt: skip
            outputs.append(row)
        else:
            move = next((m for m in used if m.item_id == line.item_id and m.amount == -line.amount), None)
            row |= {
                "used": line.amount, "expected": line.expected, "variance": plain(100 * (line.amount - line.expected) / line.expected) if line.expected else None,
                "batch": line.batch.number if line.batch else "", "only_for": str(line.only_for or ""), "rate": move and move.cost, "cost": plain(-move.value) if move and move.value is not None else None,
            }  # fmt: skip
            inputs.append(row)
    shares = [line.share for line in entry.lines.all() if line.is_made]
    recipes = [f"{entry.recipe.name} v{entry.recipe.version}"] if entry.recipe else sorted({part["of"] for part in entry.recipe_copy})
    return {
        "id": entry.id, "code": entry.code, "status": entry.status, "happened_at": entry.happened_at, "day": entry.day, "batch": entry.batch, "made_on": entry.made_on,
        "recipe": ", ".join(recipes), "purchase_id": entry.purchase_id, "supplier": entry.purchase.supplier.name if entry.purchase else "",
        "inputs": inputs, "outputs": outputs, "materials": plain(materials), "costs": extra, "extra": more, "total": None if materials is None else plain(max(materials + more, ZERO)),
        "split": "" if len(shares) < 2 else "percent" if shares[0] is not None else "amount",
        "quality": entry.quality, "grade": entry.grade, "quality_note": entry.quality_note, "note": entry.note, "undone_why": entry.undone_why,
        "corrects": entry.replaces.code if entry.replaces else "", "replaced_by": entry.replaced_by.code if hasattr(entry, "replaced_by") else "", "by": entry.made_by.full_name,
    }  # fmt: skip


def added(rows, key, start, **more):
    """Adds the numbers of `more` to the row of this key. What is not known stays not known."""
    row = rows.setdefault(key, {**start, **dict.fromkeys(more, ZERO)})
    for name, value in more.items():
        row[name] = None if row[name] is None or value is None else row[name] + value
    return row


def about(row):
    return {name: row[name] for name in ("item_id", "item", "unit")}


def by_day(asked, since, until):
    days = {}
    for one in vouchers(asked, since, until):
        day = days.setdefault(one["day"], {"day": one["day"], "total": ZERO, "used": {}, "made": {}, "vouchers": []})
        day["vouchers"].append(one)
        day["total"] = None if day["total"] is None or one["total"] is None else day["total"] + one["total"]
        for row in one["inputs"]:
            added(day["used"], row["item_id"], about(row), amount=row["used"], cost=row["cost"])
        for row in one["outputs"]:
            added(day["made"], row["item_id"], about(row), good=row["good"], rejected=row["rejected"], cost=row["cost"])
    rows = [
        {**day, "used": list(day["used"].values()), "made": list(day["made"].values())} for day in sorted(days.values(), key=lambda d: d["day"], reverse=True)
    ]
    known = [day["total"] for day in rows]
    return {"since": since, "until": until, "days": rows, "vouchers": sum(len(day["vouchers"]) for day in rows), "total": None if None in known else sum(known)}


def yields(asked, since, until):
    """Every batch beside the others of the same product. With several products in one batch, only what belongs to one of them alone is known."""
    products = {}
    for one in vouchers(asked, since, until)[::-1]:
        for out in one["outputs"]:
            if asked.item_id and out["item_id"] != asked.item_id:
                continue
            good = out["good"]
            took = [row for row in one["inputs"] if len(one["outputs"]) == 1 or row["only_for"] == out["item"]]
            products.setdefault(out["item_id"], {**about(out), "batches": []})["batches"].append(
                {
                    **{key: one[key] for key in ("id", "code", "day", "batch", "recipe")}, **{key: out[key] for key in ("good", "rejected", "yield", "cost", "each")},
                    "planned": out["planned"], "quality": one["quality"],
                    "used": [
                        {**about(row), "per_100": good and round(100 * row["used"] / good, 3), "expected": row["expected"] and out["planned"] and round(100 * row["expected"] / out["planned"], 3)}
                        for row in took
                    ],
                }
            )  # fmt: skip
    for product in products.values():
        days = {}
        for batch in product["batches"]:
            added(days, batch["day"], {"day": batch["day"]}, good=batch["good"], cost=batch["cost"])
        product["days"] = [{**day, "each": day["cost"] / day["good"] if day["cost"] is not None and day["good"] else None} for day in days.values()]
    return {"since": since, "until": until, "products": sorted(products.values(), key=lambda p: p["item"])}


def report(asked, since, until, status=""):
    found = vouchers(asked, since, until, status)
    days, products, ingredients, extras = {}, {}, {}, {}
    for one in [one for one in found if one["status"] == "posted"]:
        added(days, one["day"], {"day": one["day"]}, batches=1, total=one["total"])
        for row in one["outputs"]:
            added(products, row["item_id"], about(row), good=row["good"], rejected=row["rejected"], cost=row["cost"], batches=1)
        for row in one["inputs"]:
            added(ingredients, (one["day"], row["item_id"]), {"day": one["day"], **about(row)}, amount=row["used"], cost=row["cost"])
        for row in one["costs"]:
            added(extras, row["name"], {"name": row["name"]}, cost=row["cost"])
    for row in products.values():
        row["each"] = row["cost"] / row["good"] if row["cost"] is not None and row["good"] else None
    count = {key: sum(one["status"] == key for one in found) for key in ("draft", "posted", "undone")}
    return {
        "since": since, "until": until, "counts": count, "days": list(days.values()), "products": sorted(products.values(), key=lambda r: r["item"]),
        "ingredients": list(ingredients.values()), "extras": list(extras.values()), "batches": found,
    }  # fmt: skip


def rupee(value):
    return None if value is None else round(Decimal(value) / 100, 2)


def sheet(what, asked, since, until, status=""):
    if what == "days":
        head = [
            "Date",
            "Reference",
            "Batch",
            "Recipe",
            "Order",
            "Supplier",
            "Side",
            "Item",
            "Amount",
            "Unit",
            "Expected / planned",
            "Rejected",
            "Place",
            "Cost (₹)",
        ]
        return [head] + [
            [one["day"], one["code"], one["batch"], one["recipe"], one["purchase_id"], one["supplier"], side, row["item"], row.get("used", row.get("good")), row["unit"],
             row.get("expected", row.get("planned")), row.get("rejected"), row["place"], rupee(row["cost"])]
            for one in vouchers(asked, since, until) for side, rows in (("Used", one["inputs"]), ("Made", one["outputs"])) for row in rows
        ]  # fmt: skip
    if what == "yields":
        head = [
            "Product",
            "Date",
            "Reference",
            "Batch",
            "Good",
            "Rejected",
            "Unit",
            "Yield %",
            "Batch cost (₹)",
            "Cost of one (₹)",
            "Ingredient",
            "Used per 100 good",
            "By the recipe",
            "Unit of it",
        ]
        return [head] + [
            [p["item"], b["day"], b["code"], b["batch"], b["good"], b["rejected"], p["unit"], b["yield"], rupee(b["cost"]), rupee(b["each"]), *row]
            for p in yields(asked, since, until)["products"] for b in p["batches"] for row in ([[u["item"], u["per_100"], u["expected"], u["unit"]] for u in b["used"]] or [[None] * 4])
        ]  # fmt: skip
    found = report(asked, since, until, status)
    if what == "batches-by-day":
        return [["Date", "Batches", "Cost (₹)"], *([r["day"], r["batches"], rupee(r["total"])] for r in found["days"])]
    if what == "products":
        return [
            ["Item", "Good", "Rejected", "Unit", "Batches", "Cost (₹)", "Cost of one (₹)"],
            *([r["item"], r["good"], r["rejected"], r["unit"], r["batches"], rupee(r["cost"]), rupee(r["each"])] for r in found["products"]),
        ]
    if what == "ingredients":
        return [
            ["Date", "Item", "Amount", "Unit", "Cost (₹)"],
            *([r["day"], r["item"], r["amount"], r["unit"], rupee(r["cost"])] for r in found["ingredients"]),
        ]
    if what == "extras":
        return [["Cost", "Amount (₹)"], *([r["name"], rupee(r["cost"])] for r in found["extras"])]
    head = ["Reference", "State", "Happened", "Made", "Good", "Rejected", "Unit", "Ingredients (₹)", "Extra (₹)", "Total (₹)", "Quality", "Batch", "Note"]
    return [head] + [
        [b["code"], b["status"], b["happened_at"], o["item"], o["good"], o["rejected"], o["unit"], rupee(b["materials"]), rupee(b["extra"]), rupee(b["total"]), b["quality"], b["batch"], b["note"]]
        for b in found["batches"] for o in b["outputs"]
    ]  # fmt: skip
