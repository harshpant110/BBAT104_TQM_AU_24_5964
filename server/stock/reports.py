"""Figures about stock. All of them come from the moves, so they can never disagree with what is in stock."""

from collections import defaultdict
from datetime import timedelta
from decimal import Decimal
from math import ceil

from django.db.models import DecimalField, ExpressionWrapper, F, Q, Sum
from django.db.models.functions import Coalesce
from django.utils import timezone

from money.bills import before_gst
from money.reports import figures
from restaurant.models import Restaurant
from service.api import place_of
from service.kitchen import STEPS
from service.models import Booking, Dish, Option, OrderLine, Station

from .entries import seen_entries
from .models import Batch, Entry, EntryLine, Item, Move, Recipe, Sold
from .recipes import cost_of, costs
from .units import rounded

ZERO = Decimal(0)
Kind = Move.Kind
# What each column of the stock report holds
COLUMNS = {
    "received": [Kind.DELIVERY, Kind.RETURN], "made": [Kind.MADE], "used": [Kind.USED], "sold": [Kind.SALE, Kind.BACK], "wasted": [Kind.WASTE],
    "corrected": [Kind.CORRECTION, Kind.COUNT, Kind.OPENING],
}  # fmt: skip


# What the portions of a sold line cost, without those whose ingredients came back
KEPT_COST = ExpressionWrapper(F("cost") * (F("quantity") - F("came_back")) / F("quantity"), DecimalField(max_digits=16, decimal_places=2))


def percent_of(part, whole):
    return round(100 * Decimal(part) / Decimal(whole), 1) if whole else None


def stock_report(since, until):
    """Per item: what there was, what came, what went, and what there is. The sum always fits."""
    moves = Move.objects.filter(day__lte=until).values("item").order_by()
    fields = {name: Coalesce(Sum("amount", filter=Q(day__gte=since, kind__in=kinds)), ZERO) for name, kinds in COLUMNS.items()}
    found = {row["item"]: row for row in moves.annotate(opening=Coalesce(Sum("amount", filter=Q(day__lt=since)), ZERO), closing=Sum("amount"), **fields)}
    rows = []
    for item in Item.objects.filter(Q(is_active=True) | Q(pk__in=found)).select_related("place"):
        row = found.get(item.id) or {name: ZERO for name in ("opening", "closing", *COLUMNS)}
        rows.append(
            {"item_id": item.id, "item": item.name, "group": item.group, "unit": item.unit, "is_made": item.is_made, "place": str(item.place or "")}
            | {name: row[name] for name in ("opening", *COLUMNS, "closing")}
            | {"value": None if item.cost is None else round(max(row["closing"], ZERO) * item.cost)}
        )
    return rows


def waste(since, until):
    """What was thrown away, by item, by reason and by person. An entry that was undone counts as nothing."""
    moves = (
        Move.objects.filter(kind=Kind.WASTE, day__range=(since, until), entry__isnull=False)
        .select_related("item", "entry__made_by")
        .prefetch_related("entry__lines")
    )
    by_item, by_why, by_person = {}, defaultdict(int), defaultdict(int)
    for move in moves:
        row = by_item.setdefault(
            move.item_id, {"item_id": move.item_id, "item": move.item.name, "unit": move.item.unit, "amount": ZERO, "cost": ZERO, "is_known": True}
        )
        cost = -(move.value or 0)
        row["amount"] -= move.amount
        row["cost"] += cost
        row["is_known"] &= move.value is not None
        why = next((line.why for line in move.entry.lines.all() if line.item_id == move.item_id), "") or move.entry.why
        by_why[Entry.Why(why).label] += cost
        by_person[move.entry.made_by.full_name] += cost
    ranked = lambda totals: [{"name": n, "cost": round(c)} for n, c in sorted(totals.items(), key=lambda pair: -pair[1]) if c]  # noqa: E731
    items = sorted((row for row in by_item.values() if row["amount"]), key=lambda row: -row["cost"])
    return {
        "total": round(sum(row["cost"] for row in items)), "items": [{**row, "cost": round(row["cost"])} for row in items],
        "reasons": ranked(by_why), "people": ranked(by_person),
    }  # fmt: skip


def waste_summary(entries, asked):
    """Amounts only. What a batch lost was never in stock, so it is counted apart."""
    items, reasons, days, inside, waiting = {}, {}, defaultdict(int), 0, 0
    for entry in entries:
        days[entry.day] += 1
        waiting += entry.look == Entry.Look.WAITING
        if entry.in_batch:
            inside += 1
            continue
        for line in entry.lines.all():
            why = line.why or entry.why
            if (
                asked.item_id
                and line.item_id != asked.item_id
                or asked.why
                and why != asked.why
                or asked.is_made is not None
                and line.item.is_made != asked.is_made
            ):
                continue
            for rows, key, name in ((items, line.item_id, line.item.name), (reasons, (why, line.item.unit), Entry.Why(why).label)):
                row = rows.setdefault(key, {"name": name, "why": why, "unit": line.item.unit, "amount": ZERO})
                row["amount"] += line.amount
    return {
        "entries": sum(days.values()), "in_batch": inside, "waiting": waiting, "items": sorted(items.values(), key=lambda r: -r["amount"]),
        "reasons": sorted(reasons.values(), key=lambda r: -r["amount"]), "days": [{"day": day, "entries": n} for day, n in sorted(days.items())],
    }  # fmt: skip


def kitchen_home(with_stock):
    """The kitchen at a glance: work at each station, food that waits to be picked up, and what is low or was thrown away. No prices."""
    now, restaurant, State = timezone.now(), Restaurant.current(), OrderLine.Status
    lines = (
        OrderLine.objects.filter(status__in=STEPS, is_meal=False, ticket__number__isnull=False).select_related("ticket__station", "order__table").order_by("id")
    )
    names = [*Station.objects.filter(is_active=True), None]
    stations = {station and station.id: {"name": station.name if station else "Other", "new": 0, "cooking": 0, "ready": 0, "late": set()} for station in names}
    waiting, late = {}, {}
    for line in lines:
        station = line.ticket.station
        row = stations.setdefault(station and station.id, {"name": station.name if station else "Other", "new": 0, "cooking": 0, "ready": 0, "late": set()})
        row["new" if line.status == State.NEW else "ready" if line.status == State.READY else "cooking"] += line.quantity
        if line.status == State.READY:
            place = waiting.setdefault(line.order_id, {"order_id": line.order_id, "place": place_of(line.order), "dishes": [], "since": line.ready_at or now})
            place["dishes"].append(f"{line.quantity} × {line.name}")
            place["since"] = min(place["since"], line.ready_at or now)
        elif not line.ticket.on_hold and line.ticket.sent_at < now - timedelta(
            minutes=(station and station.target_minutes) or restaurant.kitchen_target_minutes
        ):
            row["late"].add(line.ticket_id)
            ticket = late.setdefault(
                line.ticket_id,
                {
                    "number": line.ticket.number,
                    "place": place_of(line.order),
                    "station": station.name if station else "",
                    "sent_at": line.ticket.sent_at,
                    "dishes": [],
                },
            )
            ticket["dishes"].append(f"{line.quantity} × {line.name}")
    whole = [{**row, "late": len(row["late"])} for key, row in stations.items() if key or row["new"] or row["cooking"] or row["ready"] or len(stations) == 1]
    found = {
        "now": now,
        "stations": whole,
        "waiting": sorted(waiting.values(), key=lambda row: row["since"]),
        "late": sorted(late.values(), key=lambda row: row["sent_at"]),
        "items": None,
        "waste": None,
    }
    if with_stock:
        today = restaurant.day_of()
        found["items"] = [
            {"id": i.id, "name": i.name, "unit": i.unit, "on_hand": i.on_hand, "lowest": i.lowest, "is_low": i.low_since is not None}
            for i in Item.objects.filter(is_active=True)
        ]
        moves = Move.objects.filter(kind=Kind.WASTE, day=today, entry__status=Entry.Status.POSTED).select_related("item", "entry__made_by", "entry__dish")
        found["waste"] = [
            {
                "entry_id": m.entry_id,
                "item": m.item.name,
                "amount": -m.amount,
                "unit": m.item.unit,
                "why": m.entry.get_why_display(),
                "by": m.entry.made_by.full_name,
                "at": m.at,
            }
            for m in moves
        ]
    return found


def food_cost(since, until):
    """What the sold dishes cost in ingredients, against the revenue of the same days."""
    kept = Sum(F("quantity") - F("came_back"))
    menu = Sum(ExpressionWrapper(F("line__unit_price") * (F("quantity") - F("came_back")), DecimalField(max_digits=16, decimal_places=2)))
    sold, restaurant = Sold.objects.filter(day__range=(since, until)), Restaurant.current()
    found = sold.filter(cost__isnull=False, line__part_of=None).values("dish").order_by().annotate(count=kept, sales=menu, sum=Sum(KEPT_COST))
    dishes = Dish.objects.select_related("category").in_bulk([row["dish"] for row in found])
    rows = []
    for row in found:
        dish = dishes[row["dish"]]
        # shortcut: GST inside is taken out as the rule is today, also of dishes sold before it was switched. Keep the rule on each line when that matters.
        sales = before_gst(int(row["sales"] or 0), dish, restaurant)
        rows.append(
            {
                "dish_id": dish.id, "dish": dish.name, "sold": row["count"], "sales": sales, "cost": round(row["sum"]),
                "share": percent_of(row["sum"], sales), "margin": round(sales - row["sum"]),
            }
        )  # fmt: skip
    revenue, cost = figures(since, until)["revenue"], sold.aggregate(sum=Sum(KEPT_COST))["sum"] or ZERO
    unknown = sold.filter(cost=None).exclude(way=Recipe.Way.NONE).filter(line__is_meal=False).values("dish__name").order_by("dish__name").distinct()
    return {
        "revenue": revenue, "cost": round(cost), "share": percent_of(cost, revenue), "waste": waste(since, until)["total"],
        "dishes": sorted(rows, key=lambda row: -row["cost"]), "unknown": [row["dish__name"] for row in unknown],
    }  # fmt: skip


def recipe_list():
    """Every dish, option and made item with what it takes and costs. A dish nobody has decided about yet says so."""
    cost, dishes, restaurant = costs().get, [], Restaurant.current()
    recipes = Recipe.objects.prefetch_related("lines")
    of_dish = {r.dish_id: r for r in recipes.filter(dish__isnull=False)}
    of_option = {r.option_id: r for r in recipes.filter(option__isnull=False)}
    of_item = {r.item_id: r for r in recipes.filter(item__isnull=False)}
    stock = {item.id: item for item in Item.objects.all()}
    meals = {}

    def about(recipe):
        """What to find it by, and whether there is enough for one more."""
        lines = recipe.lines.all() if recipe else []
        state = (
            "short" if any(stock[one.item_id].on_hand < one.amount for one in lines) else "low" if any(stock[one.item_id].low_since for one in lines) else ""
        )
        return {"uses": [stock[one.item_id].name for one in lines], "stock": state}

    def dish_cost(recipe):
        return None if recipe is None or recipe.way == Recipe.Way.NONE else cost_of(recipe.lines.all(), cost)

    for dish in (
        Dish.objects.filter(is_active=True, category__is_active=True)
        .select_related("category")
        .prefetch_related("parts__dish")
        .order_by("category__position", "category_id", "name", "id")
    ):
        recipe = of_dish.get(dish.id)
        each = dish_cost(recipe)
        if dish.is_meal and dish.picks_min is None:  # it takes what its dishes take
            parts = [(part.quantity, dish_cost(of_dish.get(part.dish_id))) for part in dish.parts.all()]
            each = None if any(one is None for _, one in parts) else sum((count * one for count, one in parts), each or ZERO)
        meals[dish.id] = dish.is_meal
        price = before_gst(dish.price, dish, restaurant)
        dishes.append(
            {
                "kind": "dish", "id": dish.id, "name": dish.name, "category": dish.category.name, "is_meal": dish.is_meal,
                "way": recipe.way if recipe else "", "price": price, "per_kilo": dish.per_kilo, "cost": each and round(each),
                "share": each is not None and percent_of(each, price) or None, "margin": None if each is None else round(price - each),
                "minutes": dish.prep_minutes, **about(recipe),
            }
        )  # fmt: skip
    options = [
        {
            "kind": "option", "id": o.id, "name": o.name, "category": f"{o.group.dish or 'Shared'}: {o.group.name}", "price": o.price,
            "dish_ids": [o.group.dish_id] if o.group.dish_id else [dish.id for dish in o.group.dishes.all()],
            **about(of_option.get(o.id)), "way": of_option[o.id].way if o.id in of_option else "", "cost": (each := dish_cost(of_option.get(o.id))) and round(each),
        }
        for o in Option.objects.filter(Q(group__dish=None) | Q(group__dish__is_active=True, group__dish__category__is_active=True)).select_related("group__dish").prefetch_related("group__dishes")
    ]  # fmt: skip
    made = [
        {
            "kind": "item", "id": item.id, "name": item.name, "category": "Made here", "way": "recipe" if item.id in of_item else "", "unit": item.unit,
            **about(of_item.get(item.id)),
            "cost": None if cost(item.id) is None else round(cost(item.id), 2),
        }
        for item in Item.objects.filter(is_active=True, is_made=True)
    ]  # fmt: skip
    return {"dishes": dishes, "options": options, "made": made}


def expiring():
    """Batches past their date, and those that must be used soon."""
    restaurant = Restaurant.current()
    today = restaurant.day_of()
    found = Batch.objects.filter(left__gt=0, use_by__lte=today + timedelta(days=restaurant.use_soon_days)).select_related("item__place")
    return [
        {
            "id": b.id, "item_id": b.item_id, "item": b.item.name, "unit": b.item.unit, "number": b.number, "use_by": b.use_by, "left": b.left,
            "place": str(b.item.place or ""), "days": (b.use_by - today).days, "is_past": b.use_by < today,
        }
        for b in found.order_by("use_by", "id")
    ]  # fmt: skip


def production(since, until):
    """What was made and what it took. Amounts in different units are never added up."""
    made, used, days = {}, {}, defaultdict(lambda: [ZERO, ZERO])
    per_product = defaultdict(lambda: defaultdict(lambda: [ZERO, None]))
    entries = seen_entries(kind=Entry.Kind.PRODUCTION, status=Entry.Status.POSTED, day__range=(since, until))
    count = 0
    for entry in entries:
        count += 1
        lines = entry.lines.all()
        products = [line for line in lines if line.is_made]
        for line in products:
            row = made.setdefault(
                line.item_id,
                {
                    "item_id": line.item_id,
                    "item": line.item.name,
                    "unit": line.item.unit,
                    "good": ZERO,
                    "rejected": ZERO,
                    "planned": None,
                    "failed": 0,
                    "unchecked": 0,
                },
            )
            row["good"] += line.amount
            row["rejected"] += line.rejected
            if line.expected is not None:
                row["planned"] = (row["planned"] or 0) + line.expected
            row["failed"] += entry.quality == Entry.Quality.FAILED
            row["unchecked"] += entry.quality == Entry.Quality.NONE
            day = days[entry.day, line.item]
            day[0] += line.amount
            day[1] += line.rejected
        for line in lines:
            if not line.is_made:
                row = used.setdefault(
                    line.item_id, {"item_id": line.item_id, "item": line.item.name, "unit": line.item.unit, "used": ZERO, "expected": ZERO, "gap": False}
                )
                row["used"] += line.amount
                row["expected"] += line.expected or 0
                row["gap"] |= line.expected is None
                if len(products) == 1:  # with several products, nobody knows which one took it
                    per_product[products[0].item_id][line.item][0] += line.amount
    recipes = {r.item_id: r for r in Recipe.objects.filter(item__in=made).prefetch_related("lines")}
    for item_id, row in made.items():
        row["yield"] = percent_of(row["good"], row["good"] + row["rejected"])
        recipe = recipes.get(item_id)
        by_recipe = {line.item_id: 100 * line.amount / recipe.makes for line in recipe.lines.all()} if recipe else {}
        row["per_100"] = [
            {"item": item.name, "unit": item.unit, "used": round(100 * amount / row["good"], 3), "recipe": item.id in by_recipe and round(by_recipe[item.id], 3) or None}
            for item, (amount, _) in per_product[item_id].items()
        ] if row["good"] else []  # fmt: skip
    for row in used.values():
        if row.pop("gap"):
            row["expected"] = None  # without a recipe or a plan nobody knows, and 0 would be wrong
    return {
        "entries": count, "products": list(made.values()), "ingredients": list(used.values()),
        "days": [{"day": day, "item": item.name, "unit": item.unit, "good": good, "rejected": rejected} for (day, item), (good, rejected) in sorted(days.items(), key=lambda pair: (pair[0][0], pair[0][1].name))],
    }  # fmt: skip


def prep_list(day):
    """What the kitchen will probably cook that day, going by the same weekday of the last 4 weeks, and what it takes."""
    today = Restaurant.current().day_of()
    before = [d for d in (day - timedelta(weeks=n) for n in range(1, 5)) if d < today]
    found = OrderLine.objects.filter(ticket__day__in=before, ticket__number__isnull=False, is_meal=False).exclude(status=OrderLine.Status.CANCELLED)
    days = found.values("ticket__day").distinct().count()
    dishes, needs = [], defaultdict(lambda: ZERO)
    if days:
        recipes = {r.dish_id: r for r in Recipe.objects.filter(dish__isnull=False).exclude(way=Recipe.Way.NONE).prefetch_related("lines")}
        rows = found.filter(dish__is_active=True).values("dish", "dish__name").order_by().annotate(sum=Sum(F("share") * F("quantity")))
        for row in rows:
            portions = ceil(row["sum"] / days)
            recipe = recipes.get(row["dish"])
            dishes.append({"dish_id": row["dish"], "dish": row["dish__name"], "portions": portions, "has_recipe": bool(recipe)})
            for line in recipe.lines.all() if recipe else []:
                needs[line.item_id] += portions * line.amount
    booked = Booking.objects.filter(starts_at__date=day, status__in=[Booking.Status.ASKED, Booking.Status.CONFIRMED])
    items = [
        {
            "item_id": i.id,
            "item": i.name,
            "unit": i.unit,
            "is_made": i.is_made,
            "needed": rounded(needs[i.id]),
            "on_hand": i.on_hand,
            "short": max(rounded(needs[i.id]) - i.on_hand, ZERO),
        }
        for i in Item.objects.filter(pk__in=needs)
    ]
    return {
        "day": day, "days": days, "bookings": booked.count(), "guests": booked.aggregate(n=Sum("guests"))["n"] or 0,
        "dishes": sorted(dishes, key=lambda row: (-row["portions"], row["dish"])), "items": sorted(items, key=lambda row: (not row["short"], not row["is_made"], row["item"])),
    }  # fmt: skip


def attention():
    """Numbers for the first page and the messages."""
    return {
        "low": Item.objects.filter(low_since__isnull=False).count(),
        "waste_waits": Entry.objects.filter(look=Entry.Look.WAITING, status=Entry.Status.POSTED).count(),
        "expiring": len(expiring()),
        "drafts": EntryLine.objects.filter(entry__status=Entry.Status.DRAFT).values("entry").distinct().count(),
    }
