"""Guests: the phones they use, their optional accounts, what they say about us, and the photos on the website.

Guests are not staff. They have their own accounts and their own cookies, and nothing here ever opens a staff screen.
"""

from django.db import models
from django.db.models import Q

from people.models import Staff
from service.models import Order, Photo, Table, new_table_code


class Customer(models.Model):
    """Someone the restaurant knows. With a password they made the account themselves; without one, staff wrote them down."""

    name = models.CharField(max_length=120)
    phone = models.CharField(max_length=20, blank=True)  # written the same way everywhere, see visitors.tidy_phone
    email = models.EmailField(blank=True)  # lower case
    password = models.CharField(max_length=128, blank=True)
    agreed_at = models.DateTimeField(null=True)  # to the terms
    created_at = models.DateTimeField(auto_now_add=True)
    erased_at = models.DateTimeField(null=True)

    # What staff write down
    birthday = models.DateField(null=True)
    anniversary = models.DateField(null=True)
    allergies = models.CharField(max_length=300, blank=True)  # private: only on the customer's own page, never on a ticket
    note = models.CharField(max_length=500, blank=True)
    address = models.CharField(max_length=300, blank=True)
    pincode = models.CharField(max_length=10, blank=True)
    addresses = models.JSONField(default=list)  # where things are brought to, see regulars.api.AddressIn; the first one is used unless another is chosen
    is_active = models.BooleanField(default=True)
    no_adverts = models.BooleanField(default=False)
    joined_into = models.ForeignKey("self", null=True, on_delete=models.PROTECT, related_name="+")  # the same person, written down twice

    # What they have here. Only regulars.ledger changes these, and it writes down every change.
    points = models.PositiveIntegerField(default=0)
    credit = models.PositiveBigIntegerField(default=0)

    # Bring a friend
    friend_code = models.CharField(max_length=8, blank=True)  # their own, to share
    brought_by = models.ForeignKey("self", null=True, on_delete=models.PROTECT, related_name="brought")
    brought_at = models.DateTimeField(null=True)  # when both got their points; once in a lifetime

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["friend_code"], condition=~Q(friend_code=""), name="friend_code_once"),
            # A typed number proves nothing, so an account may carry a number that staff already know. Staff can join the two.
            models.UniqueConstraint(fields=["phone"], condition=~Q(phone="") & ~Q(password=""), name="one_account_per_phone"),
            models.UniqueConstraint(fields=["email"], condition=~Q(email="") & ~Q(password=""), name="one_account_per_email"),
        ]

    def __str__(self):
        return self.name


class SignIn(models.Model):
    """A customer signed in on one device. The cookie holds the key, the database only its hash."""

    customer = models.ForeignKey(Customer, on_delete=models.CASCADE, related_name="sign_ins")
    key_hash = models.CharField(max_length=64, unique=True)
    until = models.DateTimeField()


class Device(models.Model):
    """A guest's phone or browser. It gets a cookie when it first orders or books, so it can follow that without an account."""

    key_hash = models.CharField(max_length=64, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)


class TableVisit(models.Model):
    """A table that staff opened for its guests: with this code, or the picture on a staff screen, their phones get in."""

    order = models.OneToOneField(Order, on_delete=models.CASCADE, related_name="visit", primary_key=True)
    code = models.CharField(max_length=6)
    wrong_tries = models.PositiveSmallIntegerField(default=0)
    open_until = models.DateTimeField()  # nobody orders at the table after this, until staff open it again


class Seat(models.Model):
    """A device that may see an order, and order more on it while the order is open."""

    class Way(models.TextChoices):
        ORDERED = "ordered", "Placed the order"
        FIRST = "first", "First at the table"
        CODE = "code", "Typed the code"
        SCREEN = "screen", "Scanned a staff screen"
        TAG = "tag", "Tapped the table"

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="seats")
    device = models.ForeignKey(Device, on_delete=models.CASCADE, related_name="seats")
    name = models.CharField(max_length=60, blank=True)
    way = models.CharField(max_length=10, choices=Way)
    joined_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["order", "device"], name="seat_once")]


class Tag(models.Model):
    """A tag on a table that proves with every tap that a phone is there, see tags.py."""

    table = models.ForeignKey(Table, on_delete=models.CASCADE, related_name="tags")
    code = models.CharField(max_length=20, unique=True, default=new_table_code)  # in its address
    keys = models.TextField()  # locked: three keys of the tag. Empty: an ordinary card with nothing but the printed link of the table.
    key_version = models.PositiveSmallIntegerField(default=1)
    replaces = models.ForeignKey("self", null=True, on_delete=models.SET_NULL, related_name="+")
    number = models.CharField(max_length=14, blank=True)  # its own number, known from the first tap
    count = models.PositiveIntegerField(default=0)  # how often it was read. A tap with this count or a smaller one was used already.
    tapped_at = models.DateTimeField(null=True)
    name = models.CharField(max_length=40, blank=True)  # such as: window side
    is_on = models.BooleanField(default=True)
    off_reason = models.CharField(max_length=300, blank=True)
    made_by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")  # answers for a table without a waiter

    class Meta:
        ordering = ["table__name", "id"]


class Touch(models.Model):
    """Every time an address of a tag was opened, good or not. The newest ones are kept, to look at. Nothing about the guest."""

    tag = models.ForeignKey(Tag, on_delete=models.CASCADE, related_name="touches")
    at = models.DateTimeField(auto_now_add=True)
    problem = models.CharField(max_length=100, blank=True)  # empty: it counted

    class Meta:
        ordering = ["-id"]


class Tap(models.Model):
    """A phone was held to a tag. It counts for half an hour, for one visit."""

    tag = models.ForeignKey(Tag, on_delete=models.CASCADE, related_name="taps")
    device = models.ForeignKey(Device, on_delete=models.CASCADE, related_name="taps")
    at = models.DateTimeField(auto_now_add=True)


class Rating(models.Model):
    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="ratings")
    device = models.ForeignKey(Device, null=True, on_delete=models.SET_NULL, related_name="+")
    stars = models.PositiveSmallIntegerField()
    text = models.CharField(max_length=500, blank=True)
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]
        constraints = [
            models.UniqueConstraint(fields=["order"], name="one_rating_per_order"),
            models.CheckConstraint(condition=Q(stars__range=(1, 5)), name="one_to_five_stars"),
        ]


class Issue(models.Model):
    """Something that went wrong for a guest: told by the guest online, or written down by staff."""

    class Kind(models.TextChoices):
        FOOD = "food", "Food or drink"
        SERVICE = "service", "Service"
        BILL = "bill", "Bill or payment"
        BOOKING = "booking", "Booking"
        OTHER = "other", "Something else"

    kind = models.CharField(max_length=10, choices=Kind)
    text = models.CharField(max_length=1000)
    order = models.ForeignKey(Order, null=True, on_delete=models.PROTECT, related_name="issues")
    name = models.CharField(max_length=120, blank=True)
    contact = models.CharField(max_length=254, blank=True)  # a phone number or an email address, if they want an answer
    customer = models.ForeignKey(Customer, null=True, on_delete=models.SET_NULL, related_name="issues")
    device = models.ForeignKey(Device, null=True, on_delete=models.SET_NULL, related_name="issues")
    made_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")
    at = models.DateTimeField(auto_now_add=True)
    solved_at = models.DateTimeField(null=True)
    solved_by = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")
    answer = models.CharField(max_length=1000, blank=True)  # what was done; the guest can read it

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["-id"], condition=Q(solved_at__isnull=True), name="issue_open")]

    def __str__(self):
        return f"{self.get_kind_display()} issue {self.id}"


class SitePhoto(models.Model):
    class Place(models.TextChoices):
        LOGO = "logo", "Logo"
        OPENING = "opening", "Opening photo"
        FOOD = "food", "Food"
        PLACE = "place", "The restaurant"

    place = models.CharField(max_length=10, choices=Place)
    photo = models.ForeignKey(Photo, on_delete=models.PROTECT, related_name="site_photos")
    caption = models.CharField(max_length=120, blank=True)
    description = models.CharField(max_length=200, blank=True)  # for people who cannot see it
    is_shown = models.BooleanField(default=True)
    position = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["position", "id"]
        constraints = [
            models.UniqueConstraint(fields=["place"], condition=Q(place__in=["logo", "opening"]), name="one_logo_one_opening")
        ]
