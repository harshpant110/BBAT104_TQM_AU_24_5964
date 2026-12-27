"""Stock, recipes, and buying.

What is in stock is never typed over: it is the sum of moves, which are only ever added. `Item.on_hand`, `Placed` and
`Batch.left` are kept beside it so that screens are fast; `stock/ledger.py` is the only code that writes any of them.
"""

from django.db import models
from django.db.models import Q
from django.db.models.functions import Now

from people.models import Staff
from service.models import Dish, Option, OrderLine, Photo


class Amount(models.DecimalField):
    """An amount in the item's unit, to three decimals."""

    def __init__(self, **more):
        super().__init__(**{"max_digits": 14, "decimal_places": 3, **more})


class Cost(models.DecimalField):
    """Paise for one unit. A gram can cost less than a paisa, so there are four decimals."""

    def __init__(self, **more):
        super().__init__(**{"max_digits": 16, "decimal_places": 4, **more})


class Place(models.Model):
    name = models.CharField(max_length=60)
    position = models.PositiveSmallIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["position", "id"]
        constraints = [models.UniqueConstraint("name", condition=Q(is_active=True), name="place_name_once")]

    def __str__(self):
        return self.name


class Supplier(models.Model):
    name = models.CharField(max_length=120)
    contact = models.CharField(max_length=120, blank=True)
    phone = models.CharField(max_length=20, blank=True)
    email = models.EmailField(blank=True)
    address = models.CharField(max_length=300, blank=True)
    gstin = models.CharField("GSTIN", max_length=15, blank=True)
    notes = models.CharField(max_length=500, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name", "id"]
        constraints = [models.UniqueConstraint(models.functions.Lower("name"), name="supplier_name_once")]

    def __str__(self):
        return self.name


class Item(models.Model):
    """An ingredient, or something the kitchen makes and keeps."""

    name = models.CharField(max_length=120)
    code = models.CharField(max_length=30, blank=True)
    unit = models.CharField(max_length=10)  # one of units.UNITS; every amount of this item is kept in it
    packs = models.JSONField(default=list)  # other units it comes in: [{"name": "bag", "amount": "25.000"}] is 1 bag = 25 units
    group = models.CharField(max_length=60, blank=True)
    place = models.ForeignKey(Place, null=True, on_delete=models.PROTECT, related_name="+")  # where it usually is
    supplier = models.ForeignKey(Supplier, null=True, on_delete=models.PROTECT, related_name="+")  # who usually brings it
    lowest = Amount(null=True)
    fill_to = Amount(null=True)
    look_above = Amount(null=True)  # more waste than this waits for the Manager
    is_made = models.BooleanField(default=False)  # made here, from a recipe
    keeps_days = models.PositiveSmallIntegerField(null=True)  # how long something made here can be used
    is_active = models.BooleanField(default=True)

    on_hand = Amount(default=0)
    cost = Cost(null=True)  # the weighted average of what was paid. Empty until something came in.
    low_since = models.DateTimeField(null=True)

    class Meta:
        ordering = ["name", "id"]
        constraints = [
            models.UniqueConstraint(models.functions.Lower("name"), condition=Q(is_active=True), name="item_name_once"),
            models.UniqueConstraint(models.functions.Lower("code"), condition=Q(is_active=True) & ~Q(code=""), name="item_code_once"),
        ]

    def __str__(self):
        return self.name


class Placed(models.Model):
    """How much of an item is in one place. What is in no place counts as "not placed"."""

    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="placed")
    place = models.ForeignKey(Place, on_delete=models.PROTECT, related_name="placed")
    amount = Amount()

    class Meta:
        ordering = ["place__position", "place_id"]
        constraints = [
            models.UniqueConstraint(fields=["item", "place"], name="placed_once"),
            models.CheckConstraint(condition=Q(amount__gte=0), name="placed_not_below_zero"),
        ]


class Batch(models.Model):
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="batches")
    number = models.CharField(max_length=60, blank=True)
    use_by = models.DateField(null=True)
    came_in = models.DateField()
    left = Amount()

    class Meta:
        ordering = [models.F("use_by").asc(nulls_last=True), "id"]  # the first one is used first
        constraints = [models.CheckConstraint(condition=Q(left__gte=0), name="batch_not_below_zero")]


# ---------------------------------------------------------------- recipes


class Recipe(models.Model):
    """What one portion of a dish or one choice of an option takes, or what a made item is made of."""

    class Way(models.TextChoices):
        NONE = "none", "Not tracked"
        RECIPE = "recipe", "By recipe"
        ITEM = "item", "One stock item"

    dish = models.OneToOneField(Dish, null=True, on_delete=models.CASCADE, related_name="recipe")
    option = models.OneToOneField(Option, null=True, on_delete=models.CASCADE, related_name="recipe")
    item = models.OneToOneField(Item, null=True, on_delete=models.CASCADE, related_name="recipe")
    way = models.CharField(max_length=10, choices=Way, default=Way.RECIPE)
    makes = Amount(default=1)  # for a made item: how much of it the lines below give
    note = models.TextField(blank=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(dish__isnull=False, option=None, item=None)
                | Q(dish=None, option__isnull=False, item=None)
                | Q(dish=None, option=None, item__isnull=False),
                name="recipe_is_for_one_thing",
            ),
            models.CheckConstraint(condition=Q(makes__gt=0), name="recipe_makes_something"),
        ]


class KeptRecipe(models.Model):
    """The ways one item can be made, each with a name. A change adds a version, and no version is ever changed. One of them is in use: it is the Recipe."""

    item = models.ForeignKey(Item, on_delete=models.CASCADE, related_name="kept_recipes")
    name = models.CharField(max_length=60)
    version = models.PositiveIntegerField()
    makes = Amount()
    note = models.TextField(blank=True)
    lines = models.JSONField()  # [{"item_id", "amount", "unit"}] as they were typed
    is_retired = models.BooleanField(default=False)
    is_used = models.BooleanField(default=False)
    by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")
    at = models.DateTimeField(db_default=Now())

    class Meta:
        ordering = ["name", "-version"]
        constraints = [
            models.UniqueConstraint(fields=["item", "name", "version"], name="kept_recipe_version_once"),
            models.UniqueConstraint(fields=["item"], condition=Q(is_used=True), name="kept_recipe_one_in_use"),
        ]


class RecipeLine(models.Model):
    recipe = models.ForeignKey(Recipe, on_delete=models.CASCADE, related_name="lines")
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="used_in")
    amount = Amount()
    typed = Amount()  # as the person wrote it: 250
    typed_unit = models.CharField(max_length=30)  # g

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(fields=["recipe", "item"], name="recipe_item_once"),
            models.CheckConstraint(condition=Q(amount__gt=0), name="recipe_amount_above_zero"),
        ]


# ---------------------------------------------------------------- entries: waste, production, corrections, counts, moves


class Entry(models.Model):
    """Something staff write down about stock. A draft changes nothing. Posting moves everything at once, or nothing."""

    class Kind(models.TextChoices):
        WASTE = "waste", "Waste"
        PRODUCTION = "production", "Production"
        CORRECTION = "correction", "Correction"
        COUNT = "count", "Count"
        MOVE = "move", "Move"

    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        POSTED = "posted", "Posted"
        UNDONE = "undone", "Undone"

    class Look(models.TextChoices):
        NONE = "", "Not needed"
        WAITING = "waiting", "Waiting for the Manager"
        FINE = "fine", "Looked at"
        REFUSED = "refused", "Refused"

    class Why(models.TextChoices):
        SPOILED = "spoiled", "Spoiled"
        EXPIRED = "expired", "Past its date"
        TOO_MUCH = "too_much", "Made too much"
        DAMAGED = "damaged", "Damaged"
        SENT_BACK = "sent_back", "Sent back by guests"
        TRIMMINGS = "trimmings", "Trimmings"
        TEMPERATURE = "temperature", "Wrong temperature"
        MISTAKE = "mistake", "Mistake"
        OTHER = "other", "Other"

    class Quality(models.TextChoices):
        NONE = "", "Not checked"
        PASSED = "passed", "Passed"
        FAILED = "failed", "Failed"
        AGAIN = "again", "Look again"

    key = models.UUIDField(unique=True)
    kind = models.CharField(max_length=12, choices=Kind)
    status = models.CharField(max_length=10, choices=Status, default=Status.DRAFT)
    happened_at = models.DateTimeField(db_default=Now())  # what people typed; the stock itself moves when it is posted
    day = models.DateField(null=True)  # the working day it happened on, with a number that starts again every day
    number = models.PositiveIntegerField(null=True)
    note = models.CharField(max_length=500, blank=True)  # why, or what for
    remarks = models.CharField(max_length=1000, blank=True)
    shift = models.CharField(max_length=30, blank=True)
    place = models.ForeignKey(Place, null=True, on_delete=models.PROTECT, related_name="+")
    # Waste
    why = models.CharField(max_length=12, choices=Why, blank=True)
    photo = models.ForeignKey(Photo, null=True, on_delete=models.PROTECT, related_name="+")
    dish = models.ForeignKey(Dish, null=True, on_delete=models.PROTECT, related_name="+")
    portions = models.PositiveSmallIntegerField(null=True)
    in_batch = models.BooleanField(default=False)  # its batch has taken it out of stock already: this only says why
    of_entry = models.ForeignKey("self", null=True, on_delete=models.PROTECT, related_name="+")  # that batch
    look = models.CharField(max_length=10, choices=Look, blank=True, default=Look.NONE)
    looked_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")
    looked_at = models.DateTimeField(null=True)
    look_note = models.CharField(max_length=300, blank=True)
    # Production
    batch = models.CharField(max_length=60, blank=True)  # for every product without a number of its own
    made_on = models.DateField(null=True)
    purchase = models.ForeignKey("Purchase", null=True, on_delete=models.PROTECT, related_name="+")  # the order the goods came with
    recipe = models.ForeignKey("KeptRecipe", null=True, on_delete=models.SET_NULL, related_name="+")  # the one it was planned with; empty: the one in use
    recipe_copy = models.JSONField(default=list)  # [{"item": ..., "amount": ..., "unit": ...}] as it was that day
    costs = models.JSONField(default=dict)  # paise: {"labour": ..., "energy": ..., "packing": ..., "other": ..., "recovered": ...}
    quality = models.CharField(max_length=10, choices=Quality, blank=True, default=Quality.NONE)
    grade = models.CharField(max_length=30, blank=True)
    quality_note = models.CharField(max_length=300, blank=True)
    checked_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")
    # Who did each step
    made_by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    made_at = models.DateTimeField(db_default=Now())
    posted_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")
    posted_at = models.DateTimeField(null=True)
    undone_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")
    undone_at = models.DateTimeField(null=True)
    undone_why = models.CharField(max_length=300, blank=True)
    replaces = models.OneToOneField("self", null=True, on_delete=models.PROTECT, related_name="replaced_by")

    class Meta:
        ordering = ["-id"]
        constraints = [models.UniqueConstraint(fields=["day", "number"], name="entry_number_once")]
        indexes = [models.Index(fields=["kind", "day"])]

    @property
    def code(self):
        return f"{'PR' if self.kind == self.Kind.PRODUCTION else 'SJ'}-{self.day:%Y%m%d}-{self.number:03}" if self.number else ""

    def __str__(self):
        return f"{self.get_kind_display()} {self.code or '(draft)'}"


class EntryLine(models.Model):
    """`amount` is what is used, wasted, moved, counted or corrected by. For something made it is the good part."""

    entry = models.ForeignKey(Entry, on_delete=models.CASCADE, related_name="lines")
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="+")
    is_made = models.BooleanField(default=False)
    amount = Amount()
    typed = Amount()
    typed_unit = models.CharField(max_length=30)
    expected = Amount(null=True)  # used: by the recipe. Made: what was planned. Counted: what the system thought.
    rejected = Amount(default=0)
    share = models.DecimalField(max_digits=5, decimal_places=2, null=True)  # its part of the cost, in percent
    only_for = models.ForeignKey(Item, null=True, on_delete=models.PROTECT, related_name="+")  # used for this product alone
    why = models.CharField(max_length=12, choices=Entry.Why, blank=True)  # waste: when it is not the same for the whole entry
    note = models.CharField(max_length=300, blank=True)
    place = models.ForeignKey(Place, null=True, on_delete=models.PROTECT, related_name="+")
    to_place = models.ForeignKey(Place, null=True, on_delete=models.PROTECT, related_name="+")
    batch_number = models.CharField(max_length=60, blank=True)
    use_by = models.DateField(null=True)
    batch = models.ForeignKey(Batch, null=True, on_delete=models.PROTECT, related_name="+")
    counted_at = models.DateTimeField(null=True)  # a count can be posted much later, and the kitchen goes on in between

    class Meta:
        ordering = ["id"]


# ---------------------------------------------------------------- buying


class PayWay(models.TextChoices):
    CASH = "cash", "Cash"
    UPI = "upi", "UPI"
    BANK = "bank", "Bank transfer"
    CARD = "card", "Card"
    CHEQUE = "cheque", "Cheque"
    WALLET = "wallet", "Wallet"
    OTHER = "other", "Other"
    CREDIT = "credit", "Their credit"  # goods that went back were paid already


class Wanted(models.Model):
    """The kitchen asks for goods. A Manager approves, and it becomes an order."""

    class Status(models.TextChoices):
        WAITING = "waiting", "Waiting"
        APPROVED = "approved", "Approved"
        REFUSED = "refused", "Refused"
        ORDERED = "ordered", "Ordered"

    key = models.UUIDField(unique=True)
    status = models.CharField(max_length=10, choices=Status, default=Status.WAITING)
    is_urgent = models.BooleanField(default=False)
    note = models.CharField(max_length=300, blank=True)
    asked_by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    asked_at = models.DateTimeField(db_default=Now())
    decided_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")
    decided_at = models.DateTimeField(null=True)
    answer = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-id"]


class Purchase(models.Model):
    """An order to a supplier."""

    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        SENT = "sent", "Sent"
        PARTLY = "partly", "Partly received"
        RECEIVED = "received", "Received"
        CANCELLED = "cancelled", "Cancelled"

    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="purchases")
    status = models.CharField(max_length=10, choices=Status, default=Status.DRAFT)
    expected = models.DateField(null=True)
    note = models.CharField(max_length=500, blank=True)
    made_by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    made_at = models.DateTimeField(db_default=Now())
    sent_at = models.DateTimeField(null=True)
    ended_at = models.DateTimeField(null=True)  # everything is there, or it was cancelled

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return f"Order {self.id} to {self.supplier}"


class Offer(models.Model):
    """Prices a supplier named. Accepting one makes a draft order."""

    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="offers")
    holds_until = models.DateField(null=True)
    note = models.CharField(max_length=300, blank=True)
    by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    at = models.DateTimeField(db_default=Now())
    is_active = models.BooleanField(default=True)
    purchase = models.OneToOneField(Purchase, null=True, on_delete=models.SET_NULL, related_name="offer")

    class Meta:
        ordering = ["-id"]


class Bought(models.Model):
    """An item with an amount and a price, the way it was typed: 2 bags at ₹1,250 each are 50 kg."""

    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="+")
    typed = Amount()
    typed_unit = models.CharField(max_length=30)
    amount = Amount()  # the same in the item's own unit
    price = models.PositiveIntegerField(null=True)  # paise for one typed unit, with GST

    class Meta:
        abstract = True
        ordering = ["id"]

    @property
    def value(self):
        """Paise for the whole line."""
        from .units import whole

        return None if self.price is None else whole(self.typed * self.price)


class WantedLine(Bought):
    wanted = models.ForeignKey(Wanted, on_delete=models.CASCADE, related_name="lines")
    purchase = models.ForeignKey(Purchase, null=True, on_delete=models.SET_NULL, related_name="+")


class OfferLine(Bought):
    offer = models.ForeignKey(Offer, on_delete=models.CASCADE, related_name="lines")


class PurchaseLine(Bought):
    purchase = models.ForeignKey(Purchase, on_delete=models.CASCADE, related_name="lines")
    received = Amount(default=0)


class Invoice(models.Model):
    """What a supplier wants to be paid."""

    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="invoices")
    number = models.CharField(max_length=60)
    day = models.DateField()
    due = models.DateField(null=True)
    total = models.PositiveIntegerField()  # paise, with GST
    gst = models.PositiveIntegerField(default=0)  # the part of it that is GST
    note = models.CharField(max_length=300, blank=True)
    is_cancelled = models.BooleanField(default=False)
    cancel_reason = models.CharField(max_length=300, blank=True)
    by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    at = models.DateTimeField(db_default=Now())

    class Meta:
        ordering = ["-day", "-id"]
        constraints = [
            models.UniqueConstraint("supplier", models.functions.Lower("number"), condition=Q(is_cancelled=False), name="invoice_number_once"),
            models.CheckConstraint(condition=Q(total__gt=0), name="invoice_above_zero"),
        ]

    def __str__(self):
        return f"{self.supplier}, invoice {self.number}"


class InvoicePayment(models.Model):
    """Only ever added. A mistake is taken back with a payment below zero, which says why."""

    key = models.UUIDField(unique=True)
    invoice = models.ForeignKey(Invoice, on_delete=models.PROTECT, related_name="payments")
    amount = models.IntegerField()
    way = models.CharField(max_length=10, choices=PayWay)
    day = models.DateField()
    reference = models.CharField(max_length=120, blank=True)
    takes_back = models.OneToOneField("self", null=True, on_delete=models.PROTECT, related_name="taken_back")
    by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    at = models.DateTimeField(db_default=Now())

    class Meta:
        ordering = ["id"]


class Delivery(models.Model):
    """Goods that came in, with or without an order."""

    key = models.UUIDField(unique=True)
    supplier = models.ForeignKey(Supplier, null=True, on_delete=models.PROTECT, related_name="deliveries")
    purchase = models.ForeignKey(Purchase, null=True, on_delete=models.PROTECT, related_name="deliveries")
    invoice = models.ForeignKey(Invoice, null=True, on_delete=models.PROTECT, related_name="deliveries")
    day = models.DateField()
    note = models.CharField(max_length=300, blank=True)  # such as the number on the delivery note
    by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    at = models.DateTimeField(db_default=Now())

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return f"Delivery {self.id}"


class DeliveryLine(Bought):
    delivery = models.ForeignKey(Delivery, on_delete=models.CASCADE, related_name="lines")
    purchase_line = models.ForeignKey(PurchaseLine, null=True, on_delete=models.PROTECT, related_name="+")
    place = models.ForeignKey(Place, null=True, on_delete=models.PROTECT, related_name="+")
    batch = models.ForeignKey(Batch, null=True, on_delete=models.PROTECT, related_name="+")
    went_back = Amount(default=0)


class GoneBack(models.Model):
    """Goods that went back to the supplier. Their value lowers the open invoice, or stays as credit."""

    key = models.UUIDField(unique=True)
    delivery = models.ForeignKey(Delivery, on_delete=models.PROTECT, related_name="returns")
    reason = models.CharField(max_length=300)
    value = models.PositiveIntegerField()  # paise, at the price that was paid
    off_invoice = models.PositiveIntegerField(default=0)  # how much of it lowered the invoice; the rest is credit
    by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    day = models.DateField()
    at = models.DateTimeField(db_default=Now())

    class Meta:
        ordering = ["-id"]


class GoneBackLine(models.Model):
    gone_back = models.ForeignKey(GoneBack, on_delete=models.CASCADE, related_name="lines")
    line = models.ForeignKey(DeliveryLine, on_delete=models.PROTECT, related_name="+")
    amount = Amount()


# ---------------------------------------------------------------- what was sold


class Sold(models.Model):
    """A dish that was paid, and what its ingredients cost that day. A later change of the recipe does not touch it."""

    line = models.OneToOneField(OrderLine, on_delete=models.PROTECT, related_name="sold")
    dish = models.ForeignKey(Dish, on_delete=models.PROTECT, related_name="+")
    day = models.DateField()
    quantity = models.PositiveSmallIntegerField()
    came_back = models.PositiveSmallIntegerField(default=0)  # portions whose ingredients are in stock again
    way = models.CharField(max_length=10)  # a Recipe.Way, or empty when nobody had chosen one
    cost = models.DecimalField(max_digits=16, decimal_places=2, null=True)  # paise. Empty when a cost was not known.

    class Meta:
        indexes = [models.Index(fields=["day"])]
        constraints = [models.CheckConstraint(condition=Q(came_back__lte=models.F("quantity")), name="not_more_back_than_sold")]


# ---------------------------------------------------------------- the moves


class Move(models.Model):
    """One change of stock. The database refuses to change or delete it."""

    class Kind(models.TextChoices):
        DELIVERY = "delivery", "Received"
        SALE = "sale", "Sold"
        USED = "used", "Used in production"
        MADE = "made", "Made"
        WASTE = "waste", "Waste"
        CORRECTION = "correction", "Correction"
        COUNT = "count", "Counted"
        MOVE = "move", "Moved to another place"
        BACK = "back", "Came back from a guest"
        RETURN = "return", "Sent back to the supplier"
        OPENING = "opening", "Opening stock"  # there on the first day, so it is no gain

    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="moves")
    kind = models.CharField(max_length=12, choices=Kind)
    amount = Amount()  # above zero is more stock
    balance = Amount()  # what was in stock afterwards
    cost = Cost(null=True)  # of one unit at that moment
    value = models.DecimalField(max_digits=16, decimal_places=2, null=True)  # paise, with the sign of the amount
    places = models.JSONField(default=list)  # [[place id, "2.000"]]: what changed where
    batches = models.JSONField(default=list)  # [[batch id, "-2.000"]]
    why = models.CharField(max_length=300, blank=True)
    entry = models.ForeignKey(Entry, null=True, on_delete=models.PROTECT, related_name="moves")
    order_line = models.ForeignKey(OrderLine, null=True, on_delete=models.PROTECT, related_name="stock_moves")
    delivery_line = models.ForeignKey(DeliveryLine, null=True, on_delete=models.PROTECT, related_name="+")
    gone_back = models.ForeignKey(GoneBack, null=True, on_delete=models.PROTECT, related_name="+")
    day = models.DateField()
    by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")  # nobody: a guest paid online
    at = models.DateTimeField(db_default=Now())

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["item", "day"]), models.Index(fields=["day", "kind"])]


# ---------------------------------------------------------------- allergens


class Statement(models.Model):
    """What a person said about the allergens in one thing. The newest counts, the older ones stay."""

    class Source(models.TextChoices):
        LABEL = "label", "On the label"
        SUPPLIER = "supplier", "From the supplier"
        CHECK = "check", "Checked by us"

    item = models.ForeignKey(Item, null=True, on_delete=models.PROTECT, related_name="statements")
    dish = models.ForeignKey(Dish, null=True, on_delete=models.PROTECT, related_name="statements")
    option = models.ForeignKey(Option, null=True, on_delete=models.SET_NULL, related_name="statements")  # options can be deleted, what was said cannot
    name = models.CharField(max_length=180)  # as it was called then
    says = models.JSONField()  # {allergen: "contains", "may" or "no"}; what is not in it is unknown
    scope = models.CharField(max_length=2000, blank=True)  # which product, recipe and suppliers it is about
    sources = models.JSONField(default=list)  # [{supplier_id, reference, evidence_date, valid_until, says}]; `says` above is what they add up to
    source = models.CharField(max_length=10, choices=Source, blank=True)  # source and proof: from before there could be many
    proof = models.CharField(max_length=200, blank=True)
    holds_until = models.DateTimeField(null=True)  # the first of its sources to run out
    basis = models.JSONField(default=dict)  # what it was about, see allergens.Known.basis
    by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")  # empty: from before versions were kept
    at = models.DateTimeField(db_default=Now())

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(item__isnull=False, dish=None, option=None) | Q(item=None, dish__isnull=False, option=None) | Q(item=None, dish=None),
                name="statement_is_about_one_thing",
            )
        ]

    @property
    def evidence(self):
        """Its sources. An older one has a single source, kept in its own fields."""
        until = self.holds_until and self.holds_until.isoformat()
        reference = ": ".join(filter(None, [self.get_source_display(), self.proof]))
        return self.sources or [
            {"supplier_id": None, "reference": reference, "evidence_date": self.at.date().isoformat(), "valid_until": until, "says": self.says}
        ]


class Confirmation(models.Model):
    """Somebody looked at where a statement comes from and found it right."""

    statement = models.ForeignKey(Statement, on_delete=models.PROTECT, related_name="confirmations")
    basis = models.JSONField()
    is_complete = models.BooleanField(null=True)  # whether nothing was left unknown then; empty: from before this was kept
    look_again = models.DateTimeField(null=True)
    by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    at = models.DateTimeField(db_default=Now())

    class Meta:
        ordering = ["-id"]
