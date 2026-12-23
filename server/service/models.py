from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from people.models import Staff

RATE = {"max_digits": 4, "decimal_places": 2, "null": True}  # GST percent; empty means "same as the level above"


class Category(models.Model):
    name = models.CharField(max_length=80)
    position = models.PositiveIntegerField(default=0)
    gst_rate = models.DecimalField(**RATE)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["position", "id"]
        constraints = [models.UniqueConstraint(Lower("name"), condition=Q(is_active=True), name="category_name_once")]

    def __str__(self):
        return self.name


class Photo(models.Model):
    """A square dish photo. Kept in the database, so a backup has everything."""

    code = models.CharField(max_length=64, primary_key=True)  # hash of the picture, so its address never changes meaning
    data = models.BinaryField()


class FoodType(models.TextChoices):
    VEG = "veg", "Veg"
    EGG = "egg", "Egg"
    NON_VEG = "non_veg", "Non-veg"


class Dish(models.Model):
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name="dishes")
    name = models.CharField(max_length=120)
    description = models.CharField(max_length=500, blank=True)
    price = models.PositiveIntegerField()  # paise, before GST
    food_type = models.CharField(max_length=10, choices=FoodType)
    gst_rate = models.DecimalField(**RATE)
    is_available = models.BooleanField(default=True)
    is_active = models.BooleanField(default=True)  # removed dishes stay for old orders
    position = models.PositiveIntegerField(default=0)
    photo = models.ForeignKey(Photo, null=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["position", "id"]

    def __str__(self):
        return self.name


class OptionGroup(models.Model):
    """A question to ask about a dish, such as "Size" or "Extras"."""

    dish = models.ForeignKey(Dish, on_delete=models.CASCADE, related_name="option_groups")
    name = models.CharField(max_length=60)
    pick_min = models.PositiveSmallIntegerField(default=0)
    pick_max = models.PositiveSmallIntegerField(default=1)
    position = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["position", "id"]


class Option(models.Model):
    group = models.ForeignKey(OptionGroup, on_delete=models.CASCADE, related_name="options")
    name = models.CharField(max_length=60)
    price = models.PositiveIntegerField(default=0)  # paise added to the dish
    position = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["position", "id"]


class Table(models.Model):
    name = models.CharField(max_length=20)
    section = models.CharField(max_length=40, blank=True)
    seats = models.PositiveSmallIntegerField()
    waiter = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="tables")
    blocked_reason = models.CharField(max_length=300, blank=True)  # not empty means blocked
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["section", "id"]
        constraints = [models.UniqueConstraint(Lower("name"), condition=Q(is_active=True), name="table_name_once")]

    def __str__(self):
        return f"Table {self.name}"


class Order(models.Model):
    """One visit to a table, or one takeaway. Its number is its id."""

    class Kind(models.TextChoices):
        DINE_IN = "dine_in", "Dine-in"
        TAKEAWAY = "takeaway", "Takeaway"

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        CLOSED = "closed", "Completed"
        CANCELLED = "cancelled", "Cancelled"

    key = models.UUIDField(unique=True)  # made by the screen, so a double tap opens one order
    kind = models.CharField(max_length=10, choices=Kind)
    status = models.CharField(max_length=10, choices=Status, default=Status.OPEN)
    table = models.ForeignKey(Table, null=True, on_delete=models.PROTECT, related_name="orders")
    waiter = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="orders")  # who answers for it
    opened_by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    opened_at = models.DateTimeField(auto_now_add=True)
    day = models.DateField()
    guests = models.PositiveSmallIntegerField(null=True)
    guest_name = models.CharField(max_length=120, blank=True)
    guest_phone = models.CharField(max_length=20, blank=True)
    bill_asked_at = models.DateTimeField(null=True)
    is_billed = models.BooleanField(default=False)  # an issued bill exists: the order can no longer change
    is_paid = models.BooleanField(default=False)
    closed_at = models.DateTimeField(null=True)
    cancel_reason = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["status", "-id"]), models.Index(fields=["waiter", "-id"]), models.Index(fields=["day"])]
        constraints = [
            models.UniqueConstraint(fields=["table"], condition=Q(status="open"), name="one_open_order_per_table"),
            models.CheckConstraint(
                condition=Q(kind="dine_in", table__isnull=False) | Q(kind="takeaway", table__isnull=True), name="order_table_fits_kind"
            ),
        ]

    def __str__(self):
        return f"Order {self.id}, {self.place}"

    @property
    def place(self):
        return f"Table {self.table.name}" if self.table_id else "Takeaway"


class Ticket(models.Model):
    """What goes to the kitchen in one go (the KOT)."""

    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="tickets")
    key = models.UUIDField(unique=True)
    day = models.DateField()
    number = models.PositiveIntegerField()  # starts at 1 each day
    is_priority = models.BooleanField(default=False)
    sent_at = models.DateTimeField(auto_now_add=True)
    sent_by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["id"]
        constraints = [models.UniqueConstraint(fields=["day", "number"], name="ticket_number_once_a_day")]


class OrderLine(models.Model):
    """Dishes on a ticket. Name and price are copied, so later menu changes never touch old orders."""

    class Status(models.TextChoices):
        NEW = "new", "New"
        ACCEPTED = "accepted", "Accepted"
        COOKING = "cooking", "Cooking"
        READY = "ready", "Ready"
        SERVED = "served", "Served"
        CANCELLED = "cancelled", "Cancelled"

    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="lines")
    ticket = models.ForeignKey(Ticket, on_delete=models.PROTECT, related_name="lines")
    dish = models.ForeignKey(Dish, on_delete=models.PROTECT, related_name="+")
    name = models.CharField(max_length=120)
    food_type = models.CharField(max_length=10, choices=FoodType)
    options = models.JSONField(default=list)  # [{"name": ..., "price": ...}]
    unit_price = models.PositiveIntegerField()  # paise, options included
    quantity = models.PositiveSmallIntegerField()
    note = models.CharField(max_length=200, blank=True)
    status = models.CharField(max_length=10, choices=Status, default=Status.NEW)
    ready_at = models.DateTimeField(null=True)
    served_at = models.DateTimeField(null=True)
    cancelled_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")
    cancel_reason = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["id"]
        indexes = [models.Index(fields=["status"], condition=~Q(status__in=["served", "cancelled"]), name="line_in_progress")]
        constraints = [models.CheckConstraint(condition=Q(quantity__gt=0), name="line_has_quantity")]

    @property
    def amount(self):
        return self.unit_price * self.quantity
