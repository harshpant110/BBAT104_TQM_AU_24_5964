import secrets

from django.db import models, transaction
from django.db.models import Q
from django.db.models.functions import Lower

from people.models import Staff

RATE = {"max_digits": 4, "decimal_places": 2, "null": True}  # GST percent; empty means "same as the level above"


class Category(models.Model):
    name = models.CharField(max_length=80)
    position = models.PositiveIntegerField(default=0)
    gst_rate = models.DecimalField(**RATE)
    is_active = models.BooleanField(default=True)
    for_guests = models.BooleanField(default=True)  # off: only staff can order from it
    served_from = models.TimeField(null=True)  # when guests can order from it; empty means always
    served_until = models.TimeField(null=True)

    class Meta:
        ordering = ["position", "id"]
        constraints = [models.UniqueConstraint(Lower("name"), condition=Q(is_active=True), name="category_name_once")]

    def __str__(self):
        return self.name

    def is_served(self, now):
        return within(now.time(), self.served_from, self.served_until)


def within(time, start, end):
    """Whether a time of day lies in a period, which may run past midnight. Without a period: always."""
    if start is None or end is None:
        return True
    return start <= time < end if start <= end else time >= start or time < end


class Station(models.Model):
    """A place in the kitchen, such as the tandoor. An order becomes one ticket for each station."""

    name = models.CharField(max_length=40)
    target_minutes = models.PositiveSmallIntegerField(null=True)  # empty: the kitchen's own target
    position = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["position", "id"]
        constraints = [models.UniqueConstraint(Lower("name"), condition=Q(is_active=True), name="station_name_once")]

    def __str__(self):
        return self.name


class Course(models.Model):
    """Starters, mains, desserts. Later courses wait until the waiter lets them go."""

    name = models.CharField(max_length=40)
    position = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["position", "id"]
        constraints = [models.UniqueConstraint(Lower("name"), condition=Q(is_active=True), name="course_name_once")]

    def __str__(self):
        return self.name


class Photo(models.Model):
    """A photo of a dish or of the restaurant. Kept in the database, so a backup has everything."""

    code = models.CharField(max_length=64, primary_key=True)  # hash of the picture, so its address never changes meaning
    data = models.BinaryField()


class FoodType(models.TextChoices):
    VEG = "veg", "Veg"
    EGG = "egg", "Egg"
    NON_VEG = "non_veg", "Non-veg"


# What a guest may need to avoid: the list a restaurant starts from. It can add its own, whose code is their name.
ALLERGENS = {
    "gluten": "Gluten", "milk": "Milk", "eggs": "Eggs", "nuts": "Tree nuts", "peanuts": "Peanuts", "soy": "Soy", "sesame": "Sesame",
    "mustard": "Mustard", "fish": "Fish", "shellfish": "Shellfish", "molluscs": "Molluscs", "celery": "Celery", "lupin": "Lupin",
    "sulphites": "Sulphites",
}  # fmt: skip


class Supply(models.TextChoices):
    """How GST looks at a dish."""

    TAXABLE = "taxable", "Taxable"
    NIL = "nil", "Nil rated"
    EXEMPT = "exempt", "Exempt"
    OUTSIDE = "outside", "Outside GST"
    APP = "app", "Restaurant service through a delivery app, which pays the GST"  # never of a dish, only of what was sold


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
    photo_asset = models.CharField(max_length=120, blank=True)  # slug of an optimized static photo in service/static/menu/
    is_vegan = models.BooleanField(default=False)
    spice = models.PositiveSmallIntegerField(default=0)  # 0 says nothing, 3 is very hot
    allergens = models.JSONField(default=list)  # what it contains and may contain, written by stock/allergens.py; empty says nothing
    may_contain = models.JSONField(default=list)
    # When guests can have it. Empty means always. Staff can order it at any time.
    served_from = models.TimeField(null=True)
    served_until = models.TimeField(null=True)
    season_from = models.DateField(null=True)
    season_until = models.DateField(null=True)
    returns_at = models.DateTimeField(null=True)  # a sold-out dish comes back by itself
    paused_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")  # who marked it sold out
    half_price = models.PositiveIntegerField(null=True)  # empty: no half portions
    per_kilo = models.BooleanField(default=False)  # the price is for a kilogram, and staff type the weight
    is_meal = models.BooleanField(default=False)  # a set meal: its parts are in MealPart
    picks_min = models.PositiveSmallIntegerField(null=True)  # empty: a set meal comes with everything in it
    picks_max = models.PositiveSmallIntegerField(null=True)
    course = models.ForeignKey(Course, null=True, on_delete=models.SET_NULL, related_name="+")
    station = models.ForeignKey(Station, null=True, on_delete=models.SET_NULL, related_name="+")
    is_halal = models.BooleanField(default=False)
    is_gluten_free = models.BooleanField(default=False)
    prep_minutes = models.PositiveSmallIntegerField(null=True)
    calories = models.PositiveSmallIntegerField(null=True)
    cost_price = models.PositiveIntegerField(null=True)  # paise, typed by hand; a recipe knows better
    code = models.CharField(max_length=30, blank=True)  # the restaurant's own
    barcode = models.CharField(max_length=40, blank=True)
    hsn = models.CharField(max_length=8, blank=True)  # HSN or SAC; empty: the restaurant's own
    supply = models.CharField(max_length=10, choices=Supply, default=Supply.TAXABLE)
    shared_groups = models.ManyToManyField("OptionGroup", related_name="dishes")

    class Meta:
        ordering = ["position", "id"]
        constraints = [
            models.UniqueConstraint(Lower("code"), condition=Q(is_active=True) & ~Q(code=""), name="dish_code_once"),
            models.UniqueConstraint(fields=["barcode"], condition=Q(is_active=True) & ~Q(barcode=""), name="barcode_once"),
            models.CheckConstraint(condition=Q(half_price=None) | Q(half_price__lte=models.F("price")), name="half_is_not_dearer"),
            models.CheckConstraint(condition=Q(per_kilo=False) | Q(half_price=None, is_meal=False), name="weighed_dish_is_plain"),
        ]

    def __str__(self):
        return self.name

    def is_served(self, now):
        """Whether guests can have it at this moment of the day and the year. `now` is local time."""
        return self.in_season(now) and within(now.time(), self.served_from, self.served_until)

    def in_season(self, now):
        return not ((self.season_from and now.date() < self.season_from) or (self.season_until and now.date() > self.season_until))

    @property
    def groups(self):
        """Every question about it: its own first, then the shared ones."""
        return [*self.option_groups.all(), *self.shared_groups.all()]


class MealPart(models.Model):
    """A dish inside a set meal."""

    meal = models.ForeignKey(Dish, on_delete=models.CASCADE, related_name="parts")
    dish = models.ForeignKey(Dish, on_delete=models.PROTECT, related_name="in_meals")
    quantity = models.PositiveSmallIntegerField(default=1)

    class Meta:
        ordering = ["id"]
        constraints = [models.UniqueConstraint(fields=["meal", "dish"], name="dish_once_in_a_meal")]


class OptionGroup(models.Model):
    """A question to ask about a dish, such as "Size" or "Extras". Without a dish it is shared by many."""

    dish = models.ForeignKey(Dish, null=True, on_delete=models.CASCADE, related_name="option_groups")
    name = models.CharField(max_length=60)
    pick_min = models.PositiveSmallIntegerField(default=0)
    pick_max = models.PositiveSmallIntegerField(default=1)
    position = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["position", "id"]


class Option(models.Model):
    group = models.ForeignKey(OptionGroup, on_delete=models.CASCADE, related_name="options")
    name = models.CharField(max_length=60)
    price = models.PositiveIntegerField(default=0)  # paise added to the dish
    is_usual = models.BooleanField(default=False)  # chosen already when the dish opens
    allergens = models.JSONField(default=list)
    may_contain = models.JSONField(default=list)
    position = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["position", "id"]

    def __str__(self):
        return self.name


def new_table_code():
    return secrets.token_urlsafe(9)


class Floor(models.Model):
    """A room or an outside area. Tables and floor plans name theirs in `section`."""

    name = models.CharField(max_length=40)

    class Meta:
        ordering = ["id"]
        constraints = [models.UniqueConstraint(Lower("name"), name="floor_name_once")]

    def __str__(self):
        return self.name


class Table(models.Model):
    class Shape(models.TextChoices):
        SQUARE = "square", "Square"
        ROUND = "round", "Round"
        LONG = "long", "Rectangle"
        BOOTH = "booth", "Booth"
        COUNTER = "counter", "Counter / bar seat"
        OTHER = "other", "Other"

    class Hold(models.TextChoices):
        """A state set by hand. Nothing but a person ends it."""

        NONE = "", "None"
        BLOCKED = "blocked", "Out of service"
        CLEANING = "cleaning", "Needs cleaning"
        RESERVED = "reserved", "Kept"

    name = models.CharField(max_length=20)
    label = models.CharField(max_length=40, blank=True)  # shown on the floor plan instead of the number
    section = models.CharField(max_length=40, blank=True)
    seats = models.PositiveSmallIntegerField()
    shape = models.CharField(max_length=10, choices=Shape, default=Shape.SQUARE)
    x = models.PositiveIntegerField(default=20)  # on the floor plan, in pixels
    y = models.PositiveIntegerField(default=20)
    width = models.PositiveSmallIntegerField(default=80)
    height = models.PositiveSmallIntegerField(default=80)
    is_hidden = models.BooleanField(default=False)  # the floor plan in use leaves it out
    waiter = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="tables")
    hold = models.CharField(max_length=10, choices=Hold, blank=True)
    hold_note = models.CharField(max_length=300, blank=True)
    held_at = models.DateTimeField(null=True)  # when someone last set or ended it
    notes = models.CharField(max_length=200, blank=True)
    code = models.CharField(max_length=20, unique=True, default=new_table_code)  # in the QR code on the table
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["section", "id"]
        constraints = [models.UniqueConstraint(Lower("name"), condition=Q(is_active=True), name="table_name_once")]

    def __str__(self):
        return f"Table {self.name}"


class Layout(models.Model):
    """How the tables of one floor stood when somebody saved it under a name. One of them is in use."""

    section = models.CharField(max_length=40, blank=True)
    name = models.CharField(max_length=60)
    is_current = models.BooleanField(default=False)
    places = models.JSONField(default=dict)  # {table id: {"x", "y", "width", "height"}}

    class Meta:
        ordering = ["section", "id"]
        constraints = [
            models.UniqueConstraint("section", Lower("name"), name="layout_name_once"),
            models.UniqueConstraint(fields=["section"], condition=Q(is_current=True), name="one_layout_in_use"),
        ]

    def __str__(self):
        return f"{self.section or 'Tables'}, {self.name}"


class Order(models.Model):
    """One visit to a table, or one takeaway. Its number is its id."""

    class Kind(models.TextChoices):
        DINE_IN = "dine_in", "Dine-in"
        TAKEAWAY = "takeaway", "Takeaway"

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        CLOSED = "closed", "Completed"
        CANCELLED = "cancelled", "Cancelled"

    class Source(models.TextChoices):
        STAFF = "staff", "Staff"
        WEBSITE = "website", "Website"
        KIOSK = "kiosk", "Kiosk"
        SOFTWARE = "software", "Other software"
        PLATFORM = "platform", "Delivery app"

    class Way(models.TextChoices):
        """How a takeaway order reached us."""

        COUNTER = "", "At the counter"
        PHONE = "phone", "By phone"
        CAR = "car", "Picked up by car"

    class Ended(models.TextChoices):
        """How a cancelled order ended, so its guest can be told."""

        STAFF = "staff", "Cancelled by the restaurant"
        GUEST = "guest", "Cancelled by the guest"
        DECLINED = "declined", "Declined"
        UNPAID = "unpaid", "Not paid in time"
        JOINED = "joined", "Joined with another order"

    key = models.UUIDField(unique=True)  # made by the screen, so a double tap opens one order
    kind = models.CharField(max_length=10, choices=Kind)
    source = models.CharField(max_length=10, choices=Source, default=Source.STAFF)
    way = models.CharField(max_length=10, choices=Way, blank=True)
    by_guest = models.BooleanField(default=False)  # staff opened the table, and the first dishes came from a guest's phone
    status = models.CharField(max_length=10, choices=Status, default=Status.OPEN)
    table = models.ForeignKey(Table, null=True, on_delete=models.PROTECT, related_name="orders")
    # Who answers for it. A guest's order from the website or the kiosk belongs to nobody: everyone who handles those may work on it.
    waiter = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="orders")
    opened_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")
    customer = models.ForeignKey("guests.Customer", null=True, on_delete=models.SET_NULL, related_name="orders")
    opened_at = models.DateTimeField(auto_now_add=True)
    day = models.DateField()
    number = models.CharField(max_length=20, unique=True)  # what people say and read: the day and a count, 20261224-0003
    guests = models.PositiveSmallIntegerField(null=True)
    guest_name = models.CharField(max_length=120, blank=True)
    guest_phone = models.CharField(max_length=20, blank=True)
    note = models.CharField(max_length=200, blank=True)
    came_from = models.CharField(max_length=40, blank=True)  # the delivery app or the software that sent it
    their_number = models.CharField(max_length=40, blank=True)
    gst_by_app = models.BooleanField(default=False)  # the app pays the GST on restaurant service, section 9(5) of the CGST Act
    allergies = models.JSONField(default=dict)  # {"": for everybody at the table, "3": for seat 3}
    split_from = models.ForeignKey("self", null=True, on_delete=models.PROTECT, related_name="splits")  # a second bill for one table
    joined_into = models.ForeignKey("self", null=True, on_delete=models.PROTECT, related_name="+")
    waiter_called_at = models.DateTimeField(null=True)
    payable_since = models.DateTimeField(null=True)  # accepted, and waiting for the guest to pay online
    bill_asked_at = models.DateTimeField(null=True)
    is_billed = models.BooleanField(default=False)  # an issued bill exists: the order can no longer change
    is_paid = models.BooleanField(default=False)
    closed_at = models.DateTimeField(null=True)
    cancel_reason = models.CharField(max_length=300, blank=True)
    ended = models.CharField(max_length=10, choices=Ended, blank=True)

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["status", "-id"]), models.Index(fields=["waiter", "-id"]), models.Index(fields=["day"])]
        constraints = [
            models.UniqueConstraint(fields=["table"], condition=Q(status="open", split_from=None), name="one_open_order_per_table"),
            models.CheckConstraint(
                condition=Q(kind="dine_in", table__isnull=False) | Q(kind="takeaway", table__isnull=True) | Q(kind="dine_in", source="kiosk"),
                name="order_table_fits_kind",
            ),
            models.CheckConstraint(condition=~Q(source="staff") | Q(waiter__isnull=False), name="staff_order_has_waiter"),
        ]

    ONLINE = ~Q(source="staff") | Q(by_guest=True)

    @property
    def is_online(self):
        """A guest ordered it. The others were typed by staff."""
        return self.source != self.Source.STAFF or self.by_guest

    def save(self, *args, **kwargs):
        from restaurant.models import next_number

        with transaction.atomic():
            if not self.number:
                self.number = f"{str(self.day).replace('-', '')}-{next_number(f'order {self.day}'):04d}"
            super().save(*args, **kwargs)

    def __str__(self):
        return f"Order {self.number}, {self.place}"

    @property
    def answerer(self):
        """The name of whoever answers for it."""
        return self.waiter.full_name if self.waiter_id else self.came_from or self.get_source_display()

    @property
    def place(self):
        if self.source == self.Source.PLATFORM:
            return f"{self.came_from} {self.their_number}"  # what the rider will ask for
        return f"Table {self.table.name}" if self.table_id else "Takeaway" if self.kind == self.Kind.TAKEAWAY else "Eat here"


class Ticket(models.Model):
    """What goes to the kitchen in one go (the KOT). A guest's ticket may wait first: then it has no number, and the kitchen does not see it."""

    class Wait(models.TextChoices):
        STAFF = "staff", "Someone must accept it"
        PAYMENT = "payment", "The guest must pay first"
        COURSE = "course", "A later course"
        HOLD = "hold", "Held back"
        TIME = "time", "Planned for later"

    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="tickets")
    key = models.UUIDField(unique=True)
    day = models.DateField()
    number = models.PositiveIntegerField(null=True)  # starts at 1 each day
    waits_for = models.CharField(max_length=10, choices=Wait, blank=True)
    pays_first = models.BooleanField(default=False)  # the guest wants to pay on the phone, but staff look at the order before that
    due_at = models.DateTimeField(null=True)  # a planned ticket goes to the kitchen by itself then
    station = models.ForeignKey(Station, null=True, on_delete=models.PROTECT, related_name="tickets")
    course = models.ForeignKey(Course, null=True, on_delete=models.SET_NULL, related_name="+")
    is_priority = models.BooleanField(default=False)
    on_hold = models.BooleanField(default=False)  # the kitchen has set it aside for now
    sent_at = models.DateTimeField(auto_now_add=True)  # moves to now when a waiting ticket is let through
    sent_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")  # empty: a guest

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(fields=["day", "number"], name="ticket_number_once_a_day"),
            models.CheckConstraint(condition=Q(waits_for="") | Q(number__isnull=True), name="waiting_ticket_has_no_number"),
        ]


class TicketTalk(models.Model):
    """The kitchen and the waiter about a ticket: a question, a delay, or a change the guests want."""

    class Kind(models.TextChoices):
        QUESTION = "question", "Question"  # the kitchen asks, the waiter answers
        DELAY = "delay", "Delay"  # the kitchen tells, nobody has to answer
        CHANGE = "change", "Change"  # the waiter asks, the kitchen answers

    ticket = models.ForeignKey(Ticket, on_delete=models.PROTECT, related_name="talks")
    kind = models.CharField(max_length=10, choices=Kind)
    text = models.CharField(max_length=300)
    by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    at = models.DateTimeField(auto_now_add=True)
    answer = models.CharField(max_length=300, blank=True)
    answered_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")
    answered_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["id"]


class OrderLine(models.Model):
    """Dishes on a ticket. Name and price are copied, so later menu changes never touch old orders."""

    class Status(models.TextChoices):
        WAITING = "waiting", "Waiting"  # its ticket is not with the kitchen yet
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
    # For one portion: 1 is a whole one, 0.5 a half, 0.85 is 850 grams. Stock goes down by this.
    share = models.DecimalField(max_digits=7, decimal_places=3, default=1)
    grams = models.PositiveIntegerField(null=True)  # what a weighed dish weighs without its container
    seat = models.PositiveSmallIntegerField(null=True)
    allergy = models.CharField(max_length=500, blank=True)  # copied to the line, so it stays with it wherever the dish goes
    course = models.ForeignKey(Course, null=True, on_delete=models.SET_NULL, related_name="+")
    # A set meal is one line with its price. The dishes in it are lines of their own, without a price, that belong to it.
    is_meal = models.BooleanField(default=False)
    part_of = models.ForeignKey("self", null=True, on_delete=models.CASCADE, related_name="parts")
    status = models.CharField(max_length=10, choices=Status, default=Status.NEW)
    ready_at = models.DateTimeField(null=True)
    served_at = models.DateTimeField(null=True)
    cancelled_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")
    cancel_reason = models.CharField(max_length=300, blank=True)
    refused = models.BooleanField(default=False)  # the kitchen could not make it

    class Meta:
        ordering = ["id"]
        indexes = [models.Index(fields=["status"], condition=~Q(status__in=["served", "cancelled"]), name="line_in_progress")]
        constraints = [models.CheckConstraint(condition=Q(quantity__gt=0), name="line_has_quantity")]

    @property
    def amount(self):
        return self.unit_price * self.quantity


def new_code():
    return secrets.token_urlsafe(18)


class Waiting(models.Model):
    """A party at the door that waits for a table."""

    class Status(models.TextChoices):
        WAITING = "waiting", "Waiting"
        SEATED = "seated", "Seated"
        LEFT = "left", "Left"

    name = models.CharField(max_length=120)
    phone = models.CharField(max_length=20, blank=True)
    guests = models.PositiveSmallIntegerField()
    promised_minutes = models.PositiveSmallIntegerField(null=True)
    note = models.CharField(max_length=200, blank=True)
    status = models.CharField(max_length=10, choices=Status, default=Status.WAITING)
    came_at = models.DateTimeField(auto_now_add=True)
    ended_at = models.DateTimeField(null=True)
    added_by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    order = models.OneToOneField(Order, null=True, on_delete=models.PROTECT, related_name="waited")

    class Meta:
        ordering = ["came_at"]

    def __str__(self):
        return f"{self.name}, {self.guests}"


class Booking(models.Model):
    """A table kept for guests at a time. Whoever has its code can see and cancel it: that is the link guests get."""

    class Status(models.TextChoices):
        ASKED = "asked", "Reserved"  # nobody of the staff said yes or no yet
        CONFIRMED = "confirmed", "Confirmed"
        SEATED = "seated", "Arrived"
        COMPLETED = "completed", "Completed"
        NO_SHOW = "no_show", "No show"
        CANCELLED = "cancelled", "Cancelled"
        DECLINED = "declined", "Cancelled"  # the guest reads that we said no

    key = models.UUIDField(unique=True)
    code = models.CharField(max_length=32, unique=True, default=new_code)
    status = models.CharField(max_length=10, choices=Status)
    table = models.ForeignKey(Table, null=True, on_delete=models.PROTECT, related_name="bookings")  # empty: staff choose one later
    starts_at = models.DateTimeField()
    guests = models.PositiveSmallIntegerField()
    name = models.CharField(max_length=120)
    phone = models.CharField(max_length=20, blank=True)
    email = models.EmailField(blank=True)
    note = models.CharField(max_length=300, blank=True)
    customer = models.ForeignKey("guests.Customer", null=True, on_delete=models.SET_NULL, related_name="bookings")
    order = models.OneToOneField(Order, null=True, on_delete=models.PROTECT, related_name="booking")  # once they are seated
    made_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")  # empty: the guest, online
    made_at = models.DateTimeField(auto_now_add=True)
    ended_at = models.DateTimeField(null=True)
    ended_by_guest = models.BooleanField(default=False)
    end_reason = models.CharField(max_length=300, blank=True)
    # What the last email was about. A new time or a new state gets a new email.
    mailed_for = models.DateTimeField(null=True)
    mailed_status = models.CharField(max_length=10, blank=True)
    reminded_for = models.DateTimeField(null=True)
    deposit_asked = models.PositiveBigIntegerField(default=0)  # what came in stands in money.Deposit

    class Meta:
        ordering = ["starts_at", "id"]
        indexes = [models.Index(fields=["starts_at"])]
        constraints = [models.CheckConstraint(condition=Q(guests__gt=0), name="booking_has_guests")]

    def __str__(self):
        return f"Booking {self.id}, {self.table or 'no table yet'}"

    @property
    def for_the_guest(self):
        """What the guest reads. A table that staff wrote down for them is theirs; only a request on the website waits for an answer."""
        return self.Status.CONFIRMED if self.status == self.Status.ASKED and self.made_by_id else self.status
