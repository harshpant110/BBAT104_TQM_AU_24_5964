"""What the restaurant owes its regular guests: points, store credit and gift cards. And the messages it sends them.

Balances stand on the customer and on the card, where the database refuses to go below zero. Every change is a Move, which is never edited.
"""

from django.db import models
from django.db.models import Q

from guests.models import Customer
from money.models import Bill, Method, Payment, Refund, staff


class GiftCard(models.Model):
    """A value someone paid for or was given. Its code is only shown once: the database keeps a hash and the last four letters."""

    key = models.UUIDField(unique=True)  # made by the screen, so a double tap makes one card
    code_hash = models.CharField(max_length=64, unique=True)
    ending = models.CharField(max_length=4)
    value = models.PositiveBigIntegerField()
    left = models.PositiveBigIntegerField()
    paid_by = models.CharField(max_length=10, choices=Method, blank=True)  # empty: a present from the restaurant
    reference = models.CharField(max_length=60, blank=True)
    customer = models.ForeignKey(Customer, null=True, on_delete=models.PROTECT, related_name="gift_cards")
    note = models.CharField(max_length=200, blank=True)
    is_on = models.BooleanField(default=True)
    day = models.DateField(db_index=True)
    at = models.DateTimeField(auto_now_add=True)
    by = staff()

    class Meta:
        ordering = ["-id"]
        constraints = [models.CheckConstraint(condition=Q(value__gt=0, left__lte=models.F("value")), name="card_within_its_value")]

    def __str__(self):
        return f"Gift card …{self.ending}"


class Move(models.Model):
    """One change of points, of store credit or of a gift card."""

    class What(models.TextChoices):
        POINTS = "points", "Points"
        CREDIT = "credit", "Store credit"
        CARD = "card", "Gift card"

    class Why(models.TextChoices):
        EARNED = "earned", "Earned"
        USED = "used", "Used to pay"
        BACK = "back", "Given back"
        FRIEND = "friend", "Brought a friend"
        NEW = "new", "Came through a friend"
        CORRECTED = "corrected", "Corrected"
        JOINED = "joined", "Two records joined"
        MADE = "made", "New card"

    what = models.CharField(max_length=10, choices=What)
    why = models.CharField(max_length=10, choices=Why)
    customer = models.ForeignKey(Customer, null=True, on_delete=models.PROTECT, related_name="moves")
    card = models.ForeignKey(GiftCard, null=True, on_delete=models.PROTECT, related_name="moves")
    change = models.BigIntegerField()
    after = models.PositiveBigIntegerField()
    bill = models.ForeignKey(Bill, null=True, on_delete=models.PROTECT, related_name="moves")
    payment = models.ForeignKey(Payment, null=True, on_delete=models.PROTECT, related_name="moves")
    refund = models.ForeignKey(Refund, null=True, on_delete=models.PROTECT, related_name="moves")
    points_per = models.PositiveIntegerField(null=True)  # the rule when these points were earned, for a refund later
    note = models.CharField(max_length=300, blank=True)
    day = models.DateField(db_index=True)
    at = models.DateTimeField(auto_now_add=True)
    by = staff(null=True)

    class Meta:
        ordering = ["-id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(what="card", card__isnull=False) | Q(what__in=["points", "credit"], customer__isnull=False, card=None), name="move_has_an_owner"
            ),
            models.CheckConstraint(condition=~Q(change=0), name="move_changes_something"),
        ]


class Letter(models.Model):
    """One message to many customers."""

    class Group(models.TextChoices):
        ALL = "all", "All customers"
        REGULAR = "regular", "Loyal"
        AWAY = "away", "Lapsed"
        BIRTHDAY = "birthday", "Birthday month"

    class Way(models.TextChoices):
        EMAIL = "email", "Email"
        SMS = "sms", "SMS"
        WHATSAPP = "whatsapp", "WhatsApp"

    group = models.CharField(max_length=10, choices=Group)
    way = models.CharField(max_length=10, choices=Way)
    subject = models.CharField(max_length=120, blank=True)
    text = models.CharField(max_length=600)
    campaign = models.ForeignKey("Campaign", null=True, on_delete=models.SET_NULL, related_name="letters")
    at = models.DateTimeField(auto_now_add=True)
    by = staff()

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return f"Message {self.id}"


class Campaign(models.Model):
    """A message with its group, to be sent whenever it fits, and again."""

    name = models.CharField(max_length=80)
    group = models.CharField(max_length=10, choices=Letter.Group)
    way = models.CharField(max_length=10, choices=Letter.Way)
    subject = models.CharField(max_length=120, blank=True)  # of the email; empty: the name
    text = models.CharField(max_length=600)

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return self.name


class Recipient(models.Model):
    letter = models.ForeignKey(Letter, on_delete=models.CASCADE, related_name="recipients")
    customer = models.ForeignKey(Customer, on_delete=models.CASCADE, related_name="letters")
    sent_at = models.DateTimeField(null=True)
    tries = models.PositiveSmallIntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["letter", "customer"], name="one_letter_each")]
        indexes = [models.Index(fields=["letter"], condition=Q(sent_at=None), name="letter_unsent")]
