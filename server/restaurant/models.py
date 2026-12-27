from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal
from urllib.parse import quote

from django.db import connection, models
from django.db.models import Q
from django.db.models.functions import Now
from django.utils import timezone


class GstStatus(models.TextChoices):
    NONE = "none", "Not registered"
    COMPOSITION = "composition", "Composition scheme"
    REGULAR = "regular", "Registered"


class GstSplit(models.TextChoices):
    CGST_SGST = "cgst_sgst", "CGST and SGST"
    IGST = "igst", "IGST"


def closed_all_week():
    return [[] for _ in range(7)]


class Restaurant(models.Model):
    """The one restaurant this system runs, and its settings. The database refuses a second row."""

    id = models.PositiveSmallIntegerField(primary_key=True, default=1)
    name = models.CharField(max_length=120)
    legal_name = models.CharField(max_length=160, blank=True)
    trade_name = models.CharField(max_length=160, blank=True)  # on bills in place of the name
    branch_name = models.CharField(max_length=80, default="Main Branch")
    address = models.CharField(max_length=300, blank=True)
    phone = models.CharField(max_length=20, blank=True)
    email = models.EmailField(blank=True)
    gstin = models.CharField("GSTIN", max_length=15, blank=True)
    invoice_footer = models.CharField(max_length=300, blank=True)
    opening_hours = models.JSONField(default=closed_all_week)  # Monday first; each day a list of ["11:00", "15:00"]

    # Tax registration, set by the Owner
    gst_status = models.CharField(max_length=20, choices=GstStatus, default=GstStatus.NONE)
    gst_since = models.DateField(null=True)  # the registration counts from this day; empty: it always did
    supply_state = models.CharField(max_length=2, blank=True)  # where the guests are served; empty: the state of the GSTIN
    hsn = models.CharField(max_length=8, default="996331")  # HSN or SAC of a dish that has none of its own
    gst_rate = models.DecimalField(max_digits=4, decimal_places=2, default=Decimal("5.00"))  # unless a dish or category has its own
    invoice_prefix = models.CharField(max_length=3, blank=True)

    # Service settings, set by the Manager
    service_charge_percent = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    service_charge_amount = models.PositiveIntegerField(default=0)  # and a fixed amount for each bill, in paise
    prices_with_gst = models.BooleanField(default=False)  # the menu prices have GST inside; without it GST comes on top
    round_to_rupee = models.BooleanField(default=True)
    kitchen_target_minutes = models.PositiveSmallIntegerField(default=15)
    fast_kitchen = models.BooleanField(default=False)  # a new ticket is cooked at once, without accepting it first
    no_kitchen = models.BooleanField(default=False)  # a simple counter: orders are only bills, set by the Owner
    owner_approves_prices = models.BooleanField(default=False)  # a Manager's new prices wait for the Owner

    # The website: words, set by the Owner and the Manager. Empty means it is not shown.
    tagline = models.CharField(max_length=160, blank=True)
    story = models.TextField(blank=True)
    site_address = models.JSONField(default=dict)  # {"line1", "line2", "city", "region", "postal_code", "country"}; empty: the address of the branch
    latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True)
    longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True)
    directions = models.CharField(max_length=1000, blank=True)
    map_link = models.URLField(max_length=500, blank=True)  # without a latitude and longitude
    links = models.JSONField(default=list)  # [{"name": ..., "url": ...}]
    booking_note = models.CharField(max_length=500, blank=True)
    takeaway_note = models.CharField(max_length=500, blank=True)

    # Stock rules, set by the Manager
    use_soon_days = models.PositiveSmallIntegerField(default=7)  # goods whose use-by date is this near are listed
    price_rise_percent = models.DecimalField(max_digits=5, decimal_places=2, default=5)  # a delivery that costs more than this stands out
    batch_costs = models.BooleanField(default=False)  # on: labour, gas and packing count in what a batch costs

    # The allergens this restaurant looks at, and where that list comes from. Empty: nothing about allergens anywhere.
    allergens = models.JSONField(default=list)
    allergen_names = models.JSONField(default=dict)  # {code: name} of those the restaurant calls something else than service.models.ALLERGENS does
    allergens_on = models.BooleanField(default=False)  # off: nothing about allergens is written down or shown
    allergen_source = models.CharField(max_length=2000, blank=True)

    # What guests can do by themselves, set by the Owner
    online_bookings = models.BooleanField(default=False)
    bookings_wait = models.BooleanField(default=False)  # on: staff confirm each booking
    booking_emails = models.BooleanField(default=True)
    booking_reminders = models.BooleanField(default=True)
    reminder_hours = models.PositiveSmallIntegerField(default=24)
    table_ordering = models.BooleanField(default=True)
    first_table_order_waits = models.BooleanField(default=False)
    tag_ordering = models.BooleanField(default=False)  # a tap on the tag of a table is as good as its code; set by the Manager
    tags_open_tables = models.BooleanField(default=False)  # and the first order after a tap opens the table
    online_takeaway = models.BooleanField(default=False)
    takeaway_waits = models.BooleanField(default=True)  # on: staff accept each order
    smallest_takeaway = models.PositiveIntegerField(default=0)
    is_paused = models.BooleanField(default=False)  # the kitchen has enough to do: no new orders from guests

    # Website takeaway can cost more or less than the menu: by per cent, or by an amount for each dish. Set by the Owner.
    online_price_percent = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    online_price_amount = models.IntegerField(default=0)
    # Where guests pay by UPI without a provider
    upi_address = models.CharField(max_length=100, blank=True)
    upi_name = models.CharField(max_length=60, blank=True)

    # Kiosk, set by the Owner: what guests can order there, and the secret in its address
    kiosk_ways = models.CharField(max_length=10, blank=True, choices=[("", "Off"), ("dine_in", "Eat here"), ("takeaway", "Take away"), ("both", "Both")])
    kiosk_code = models.CharField(max_length=32, blank=True)

    # Online payments, set by the Owner
    payment_provider = models.CharField(max_length=20, blank=True)
    other_gateways = models.JSONField(default=list)  # [{"name", "url"}] the Owner wants to remember; no payments go through them
    payments_are_live = models.BooleanField(default=False)

    # Money rules, set by the Owner. Amounts are in paise.
    cash_needs_till = models.BooleanField(default=True)
    refund_limit = models.PositiveIntegerField(default=0)  # what a cashier may give back on one bill without asking
    owner_approves_discount_percent = models.DecimalField(max_digits=5, decimal_places=2, null=True)
    owner_approves_refund = models.PositiveIntegerField(null=True)
    most_discount_percent = models.DecimalField(max_digits=5, decimal_places=2, default=20)  # of a bill without a Manager
    discount_needs_reason = models.BooleanField(default=True)
    cancel_limit = models.PositiveIntegerField(default=0)  # what a waiter may cancel on one order after it was sent, without asking
    owner_approves_expense = models.PositiveIntegerField(null=True)
    expense_limit = models.PositiveIntegerField(default=0)  # what a cashier may spend in a day without asking
    # What the Owner is told about. Empty means never.
    watch_discount_percent = models.DecimalField(max_digits=5, decimal_places=2, null=True, default=30)  # taken off one bill
    watch_cancels = models.PositiveSmallIntegerField(null=True, default=5)  # dishes and bills cancelled by one person in a day
    watch_till_difference = models.PositiveIntegerField(null=True, default=50000)
    watch_refund = models.PositiveIntegerField(null=True, default=200000)
    watch_expense_rise = models.PositiveSmallIntegerField(null=True, default=50)  # of a category, over the average of three months
    sales_target = models.PositiveIntegerField(null=True)  # revenue of a day
    # Points and friends, set by the Owner
    points_per = models.PositiveIntegerField(null=True, default=10000)  # what earns one point; empty: nobody collects points
    point_worth = models.PositiveIntegerField(default=100)
    friends_on = models.BooleanField(default=False)
    friend_points = models.PositiveIntegerField(default=15)  # for whoever shared their code
    new_friend_points = models.PositiveIntegerField(default=10)
    friend_smallest_bill = models.PositiveIntegerField(default=20000)
    # Copies of all data, set by the Owner
    backup_every = models.PositiveSmallIntegerField(default=1)  # days, when neither of the two below is set
    backup_weekday = models.PositiveSmallIntegerField(null=True)  # 1 is Monday
    backup_monthday = models.PositiveSmallIntegerField(null=True)  # in a shorter month its last day
    backup_hour = models.PositiveSmallIntegerField(default=3)
    backup_keep = models.PositiveSmallIntegerField(default=30)  # so many copies, the newest ones
    day_starts_at = models.PositiveSmallIntegerField(default=4)  # an hour: work after midnight belongs to the evening before

    class Meta:
        constraints = [models.CheckConstraint(condition=Q(id=1), name="only_one_restaurant")]

    def __str__(self):
        return self.name

    @classmethod
    def current(cls):
        return cls.objects.filter(pk=1).first()

    @property
    def address_lines(self):
        a = self.site_address
        city = ", ".join(filter(None, [" ".join(filter(None, [a.get("postal_code"), a.get("city")])), a.get("region")]))
        return [*filter(None, [a.get("line1"), a.get("line2"), city, a.get("country")])] or self.address.splitlines()

    @property
    def address_for_guests(self):
        return ", ".join(self.address_lines)

    @property
    def map_address(self):
        """Where the map leads there: the exact place, the link the Owner gave, or the address."""
        if self.map_link and self.latitude is None:
            return self.map_link
        place = f"{self.latitude:f},{self.longitude:f}" if self.latitude is not None else self.address_for_guests
        return f"https://www.google.com/maps/dir/?api=1&destination={quote(place, safe=',')}" if place else ""

    @property
    def has_service_charge(self):
        return bool(self.service_charge_percent or self.service_charge_amount)

    def online_price(self, price, is_option=False):
        """What a dish or an option costs as website takeaway. Percentages give whole rupees, the amount counts once for each dish."""
        if self.online_price_percent:
            return int((price * (100 + self.online_price_percent) / 10000).quantize(Decimal(1), ROUND_HALF_UP)) * 100
        return price if is_option else max(0, price + self.online_price_amount)

    @property
    def gst_status_now(self):
        started = not self.gst_since or self.gst_since <= self.day_of()
        return self.gst_status if started else GstStatus.NONE

    @property
    def charges_gst(self):
        return self.gst_status_now == GstStatus.REGULAR

    @property
    def state(self):
        """The state the guests are served in. It decides between CGST with SGST and IGST."""
        return self.supply_state or self.gstin[:2]

    @property
    def gst_split(self):
        return GstSplit.IGST if self.gstin and self.state != self.gstin[:2] else GstSplit.CGST_SGST

    def day_of(self, moment=None):
        """The working day a moment belongs to."""
        return (timezone.localtime(moment) - timedelta(hours=self.day_starts_at)).date()


class SpecialDay(models.Model):
    """Other opening hours for one date. No hours means closed."""

    day = models.DateField(unique=True)
    hours = models.JSONField(default=list)
    note = models.CharField(max_length=160, blank=True)

    class Meta:
        ordering = ["day"]

    def __str__(self):
        return f"{self.day:%d %b %Y}"


class Closure(models.Model):
    """Closed for a while, first and last day included. It wins over every other rule about hours."""

    first = models.DateField()
    last = models.DateField()
    note = models.CharField(max_length=160, blank=True)

    class Meta:
        ordering = ["first"]
        constraints = [models.CheckConstraint(condition=Q(last__gte=models.F("first")), name="closure_ends_after_it_starts")]

    def __str__(self):
        return f"{self.first:%d %b %Y} to {self.last:%d %b %Y}"


class Backup(models.Model):
    """Written by the backup job (deploy/backup.sh) after it has restored the copy and counted what is in it."""

    at = models.DateTimeField(db_default=Now())
    is_good = models.BooleanField()
    note = models.CharField(max_length=300, blank=True)
    file = models.CharField(max_length=120, blank=True)
    size = models.BigIntegerField(default=0)
    by_hand = models.BooleanField(default=False)
    outside_at = models.DateTimeField(null=True)  # when it reached the storage outside


class BackupJob(models.Model):
    """What the Owner asks the backup service to do. It has no other way of talking to the app."""

    what = models.CharField(max_length=10, choices=[("make", "Make a copy"), ("restore", "Put a copy back"), ("forget", "Delete data from before")])
    file = models.CharField(max_length=120, blank=True)
    asked_by = models.ForeignKey("people.Staff", null=True, on_delete=models.PROTECT, related_name="+")
    asked_at = models.DateTimeField(auto_now_add=True)
    started_at = models.DateTimeField(null=True)
    done_at = models.DateTimeField(null=True)
    problem = models.CharField(max_length=300, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["what"], condition=Q(done_at=None), name="one_backup_job_of_a_kind")]


class Moved(models.Model):
    """When a table of the database changed last, for the screens that show it (see restroflow/pulse.py)."""

    name = models.CharField(max_length=80, primary_key=True)
    version = models.BigIntegerField()


class Storage(models.Model):
    """Where copies also go, outside this computer: any storage that speaks the S3 language. There is one at most."""

    address = models.CharField(max_length=200)
    region = models.CharField(max_length=40)
    bucket = models.CharField(max_length=80)
    folder = models.CharField(max_length=80, blank=True)
    key_id = models.CharField(max_length=160)
    locked_key = models.CharField(max_length=600)
    is_on = models.BooleanField(default=True)
    tried_at = models.DateTimeField(null=True)
    problem = models.CharField(max_length=300, blank=True)

    class Meta:
        constraints = [models.CheckConstraint(condition=Q(id=1), name="only_one_storage")]


class Counter(models.Model):
    name = models.CharField(max_length=40, primary_key=True)
    value = models.PositiveIntegerField()


def next_number(name):
    """The next number in a series, without gaps: if the caller's transaction fails, the number is not used up."""
    assert connection.in_atomic_block
    with connection.cursor() as cursor:
        cursor.execute(
            "INSERT INTO restaurant_counter (name, value) VALUES (%s, 1) ON CONFLICT (name) DO UPDATE SET value = restaurant_counter.value + 1 RETURNING value",
            [name],
        )
        return cursor.fetchone()[0]
