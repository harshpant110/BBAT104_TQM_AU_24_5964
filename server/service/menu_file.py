"""The menu as a file: download it, fill it in, look at what would change, and take it over."""

from collections import Counter
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Max
from ninja import Router

from people.access import Problem, needs
from people.audit import record
from restaurant.sheets import download, is_formula, read_sheet

from .menu import ask_prices, check_dish, menu_state, needs_owner
from .models import Category, Course, Dish, FoodType, Station

router = Router()

# field: (heading, how the example is filled in)
COLUMNS = {
    "name": ("Name", "Paneer Tikka"), "category": ("Category", "Starters"), "price": ("Price", 280), "half_price": ("Half price", 160),
    "food_type": ("Food type", "Veg"), "description": ("Description", "Grilled cottage cheese with peppers"), "gst_rate": ("GST %", 5),
    "code": ("Code", "ST01"), "barcode": ("Barcode", ""), "hsn": ("HSN or SAC", ""), "course": ("Course", ""), "station": ("Station", ""),
    "prep_minutes": ("Preparation minutes", 15), "calories": ("Calories", ""), "cost_price": ("Cost price", 90), "spice": ("Spice", 2),
    "is_vegan": ("Vegan", "No"), "is_halal": ("Halal", ""), "is_gluten_free": ("Gluten-free", ""),
}  # fmt: skip
OTHER_NAMES = {
    "dish": "name", "item": "name", "item name": "name", "rate": "price", "mrp": "price", "type": "food_type", "veg/non-veg": "food_type",
    "gst": "gst_rate", "gst rate": "gst_rate", "tax": "gst_rate", "hsn": "hsn", "sac": "hsn", "hsn code": "hsn", "gluten free": "is_gluten_free",
    "minutes": "prep_minutes", "cost": "cost_price", "item code": "code",
}  # fmt: skip
HEADINGS = {heading.lower(): field for field, (heading, _) in COLUMNS.items()} | OTHER_NAMES
MOST = {"name": 120, "category": 80, "description": 500, "code": 30, "barcode": 40, "hsn": 8, "course": 40, "station": 40}
FOOD = {
    "veg": FoodType.VEG, "vegetarian": FoodType.VEG, "v": FoodType.VEG, "egg": FoodType.EGG, "non-veg": FoodType.NON_VEG, "nonveg": FoodType.NON_VEG,
    "non veg": FoodType.NON_VEG, "non_veg": FoodType.NON_VEG, "nv": FoodType.NON_VEG,
}  # fmt: skip
YES_NO = {"yes": True, "y": True, "true": True, "1": True, "no": False, "n": False, "false": False, "0": False}


@router.get("/menu/file.{kind}", auth=needs("manage_menu"))
def download_menu(request, kind: str, empty: bool = False):
    """The menu as it is now, or an empty file with one example line."""
    if kind not in ("xlsx", "csv"):
        raise Problem(404, "not_found", "That was not found.")
    rows = [[heading for heading, _ in COLUMNS.values()]]
    if empty:
        rows.append([example for _, example in COLUMNS.values()])
    else:
        found = Dish.objects.filter(is_active=True, category__is_active=True, is_meal=False, per_kilo=False)
        for dish in found.select_related("category", "course", "station").order_by("category__position", "category_id", "position", "id"):
            rows.append([shown(dish, field) for field in COLUMNS])
    return download("menu-example" if empty else "menu", {"Menu": rows}, kind)


def shown(dish, field):
    value = getattr(dish, field)
    if field in ("price", "half_price", "cost_price"):
        return None if value is None else value / 100
    if field == "food_type":
        return dish.get_food_type_display()
    if field.startswith("is_"):
        return "Yes" if value else "No"
    return str(value) if field in ("category", "course", "station") and value else float(value) if isinstance(value, Decimal) else value


def number(text, most, places=0):
    try:
        value = Decimal(text.replace(",", "").removeprefix("₹").strip().removesuffix("%"))
    except InvalidOperation:
        raise ValueError(f"“{text}” is not a number") from None
    if not value.is_finite() or not 0 <= value <= most or value != value.quantize(Decimal(10) ** -places):
        raise ValueError(f"“{text}” is not a number that fits here")
    return value


def understand(field, text):
    """What a cell means. Raises ValueError with the reason when it makes no sense."""
    if is_formula(text):
        raise ValueError("a cell cannot start with =, +, - or @")
    if field in ("price", "half_price", "cost_price"):
        return int(number(text, 1_000_000, 2) * 100)
    if field == "gst_rate":
        return number(text, 50, 2)
    if field in ("prep_minutes", "calories", "spice"):
        value = int(number(text, {"prep_minutes": 600, "calories": 9999, "spice": 3}[field]))
        return value or None if field == "prep_minutes" else value
    if field == "food_type":
        if text.lower() not in FOOD:
            raise ValueError(f"“{text}” is not veg, egg or non-veg")
        return FOOD[text.lower()]
    if field.startswith("is_"):
        if text.lower() not in YES_NO:
            raise ValueError(f"“{text}” is not yes or no")
        return YES_NO[text.lower()]
    if len(text) > MOST[field]:
        raise ValueError(f"{COLUMNS[field][0]} is longer than {MOST[field]} letters")
    if field == "hsn" and not (text.isdecimal() and len(text) in (4, 6, 8)):
        raise ValueError(f"“{text}” is not an HSN or SAC code: 4, 6 or 8 digits")
    return text


@router.post("/menu/file", auth=needs("manage_menu"))
@transaction.atomic
def import_menu(request, save: bool = False, skip_problems: bool = False, food_type: str = ""):
    """Without `save` it only says what would happen. A line with a problem stops the whole file, unless it may be skipped."""
    lines = read_sheet(request, HEADINGS)
    menu = Known()
    rows, prices, ready = [], {}, []
    later = needs_owner(request.user)
    for line, cells in lines:
        try:
            dish, what, text = menu.take(cells, FOOD.get(food_type), prices if later else None)
        except ValueError as problem:
            rows.append({"line": line, "name": cells.get("name", ""), "what": "problem", "text": f"{problem}"[:1].upper() + f"{problem}"[1:]})
            continue
        rows.append({"line": line, "name": dish.name, "what": what, "text": text})
        if what != "same":
            ready.append(dish)
    tally = Counter(row["what"] for row in rows)
    if save:
        if tally["problem"] and not skip_problems:
            raise Problem(409, "has_problems", "Some lines have problems. Correct them, or choose to skip them.")
        menu.save(ready)
        if prices:
            ask_prices(request, {dish.id: new for dish, new in prices.items()}, f"New prices from a menu file, {len(prices)} dishes", "Menu file")
        record(request, "menu_imported", new=tally["new"], changed=tally["change"], skipped=tally["problem"])
    return {
        "rows": rows, "new": tally["new"], "changed": tally["change"], "same": tally["same"], "problems": tally["problem"],
        "categories": [c.name for c in menu.new_categories], "prices_wait": len(prices), "saved": save,
        **({"menu": menu_state(full=True)} if save else {}),
    }  # fmt: skip


class Known:
    """The menu while a file is read: what is there already, and what the lines before this one added."""

    def __init__(self):
        self.categories = {c.name.lower(): c for c in Category.objects.filter(is_active=True)}
        self.courses = {c.name.lower(): c for c in Course.objects.filter(is_active=True)}
        self.stations = {s.name.lower(): s for s in Station.objects.filter(is_active=True)}
        dishes = Dish.objects.select_for_update(of=("self",)).filter(is_active=True).select_related("category", "course", "station")
        self.by_code, self.by_name, self.by_barcode = {}, {}, {}
        for dish in dishes.order_by("id"):
            self.remember(dish)
        self.new_categories, self.seen = [], set()

    def remember(self, dish):
        self.by_name.setdefault((dish.category.name.lower(), dish.name.lower()), dish)
        if dish.code:
            self.by_code[dish.code.lower()] = dish
        if dish.barcode:
            self.by_barcode[dish.barcode] = dish

    def take(self, cells, usual_food, prices):
        """Reads one line into a dish, without saving it. Empty cells change nothing."""
        values = {field: understand(field, text) for field, text in cells.items() if text}
        name, category, code = values.get("name", ""), values.pop("category", ""), values.get("code", "").lower()
        dish = self.by_code.get(code) if code else None
        dish = dish or self.by_name.get((category.lower(), name.lower()))
        is_new = dish is None
        if is_new:
            missing = [COLUMNS[f][0] for f, v in (("name", name), ("category", category), ("price", values.get("price"))) if v in ("", None)]
            if missing:
                raise ValueError(f"{' and '.join(missing)} missing")
            values.setdefault("food_type", usual_food)
            if not values["food_type"]:
                raise ValueError("food type missing: veg, egg or non-veg")
            dish = Dish()
        elif id(dish) in self.seen:
            raise ValueError("this dish is in the file twice")
        if dish.is_meal or dish.per_kilo:
            raise ValueError("set meals and dishes sold by weight are changed on the Menu screen")
        for field, known in (("course", self.courses), ("station", self.stations)):
            if field in values:
                if values[field].lower() not in known:
                    raise ValueError(f"there is no {field} “{values[field]}”")
                values[field] = known[values[field].lower()]
        owner = self.by_barcode.get(values.get("barcode"))
        if owner and owner is not dish:
            raise ValueError(f"{owner} already has this barcode")
        if code and self.by_code.get(code, dish) is not dish:
            raise ValueError(f"{self.by_code[code]} already has this code")
        if category:
            values["category"] = self.category(category)
        changed = {field: value for field, value in values.items() if is_new or getattr(dish, field) != value}
        before = {field: shown(dish, field) for field in changed} if not is_new else {}
        old = {field: getattr(dish, field) for field in changed} if not is_new else {}
        for field, value in changed.items():
            setattr(dish, field, value)
        try:
            check_dish(dish)
        except ValueError:
            for field, value in old.items():
                setattr(dish, field, value)
            raise
        self.seen.add(id(dish))
        self.remember(dish)
        if is_new:
            return dish, "new", f"{dish.category}, ₹{dish.price / 100:g}"
        text = ", ".join(f"{COLUMNS[f][0]}: {before[f] if before[f] not in ('', None) else 'empty'} to {shown(dish, f)}" for f in changed)
        waits = {field: changed[field] for field in ("price", "half_price") if field in changed} if prices is not None else {}
        if waits:  # the Owner decides about prices, so the dish keeps the old one for now
            prices[dish] = waits
            for field in waits:
                setattr(dish, field, old[field])
        return dish, "change" if changed else "same", text

    def category(self, name):
        found = self.categories.get(name.lower())
        if not found:
            found = self.categories[name.lower()] = Category(name=name)
            self.new_categories.append(found)
        return found

    def save(self, dishes):
        last = Category.objects.aggregate(last=Max("position"))["last"] or 0
        wanted = {id(dish.category) for dish in dishes}
        for i, category in enumerate((c for c in self.new_categories if id(c) in wanted), start=1):
            category.position = last + i
            category.save()
        positions = dict(Dish.objects.values_list("category").annotate(last=Max("position")))
        for dish in dishes:
            dish.category = dish.category  # copies the id of a category that was saved a moment ago
            if not dish.pk:
                dish.position = positions[dish.category_id] = positions.get(dish.category_id, 0) + 1
            dish.save()
