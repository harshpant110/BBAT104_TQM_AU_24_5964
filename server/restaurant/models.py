from datetime import timedelta
from decimal import Decimal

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
    address = models.CharField(max_length=300, blank=True)
    phone = models.CharField(max_length=20, blank=True)
    email = models.EmailField(blank=True)
    gstin = models.CharField("GSTIN", max_length=15, blank=True)
    invoice_footer = models.CharField(max_length=300, blank=True)
    opening_hours = models.JSONField(default=closed_all_week)  # Monday first; each day a list of ["11:00", "15:00"]

    # Tax registration, set by the Owner
    gst_status = models.CharField(max_length=20, choices=GstStatus, default=GstStatus.NONE)
    gst_split = models.CharField(max_length=20, choices=GstSplit, default=GstSplit.CGST_SGST)
    gst_rate = models.DecimalField(max_digits=4, decimal_places=2, default=Decimal("5.00"))  # unless a dish or category has its own
    invoice_prefix = models.CharField(max_length=3, blank=True)

    # Service settings, set by the Manager
    service_charge_percent = models.DecimalField(max_digits=4, decimal_places=2, default=0)
    round_to_rupee = models.BooleanField(default=True)
    kitchen_target_minutes = models.PositiveSmallIntegerField(default=15)

    # Money rules, set by the Owner. Amounts are in paise.
    cash_needs_till = models.BooleanField(default=True)
    refund_limit = models.PositiveIntegerField(default=0)  # what a cashier may give back on one bill without asking
    owner_approves_discount_percent = models.DecimalField(max_digits=5, decimal_places=2, null=True)
    owner_approves_refund = models.PositiveIntegerField(null=True)
    day_starts_at = models.PositiveSmallIntegerField(default=4)  # an hour: work after midnight belongs to the evening before

    class Meta:
        constraints = [models.CheckConstraint(condition=Q(id=1), name="only_one_restaurant")]

    def __str__(self):
        return self.name

    @classmethod
    def current(cls):
        return cls.objects.filter(pk=1).first()

    @property
    def charges_gst(self):
        return self.gst_status == GstStatus.REGULAR

    def day_of(self, moment=None):
        """The working day a moment belongs to."""
        return (timezone.localtime(moment) - timedelta(hours=self.day_starts_at)).date()


class Backup(models.Model):
    """Written by the backup job (deploy/backup.sh) after it has restored the copy and counted what is in it."""

    at = models.DateTimeField(db_default=Now())
    is_good = models.BooleanField()
    note = models.CharField(max_length=300, blank=True)


class Counter(models.Model):
    name = models.CharField(max_length=40, primary_key=True)
    value = models.PositiveIntegerField()


def next_number(name):
    """The next number in a series, without gaps: if the caller's transaction fails, the number is not used up."""
    assert connection.in_atomic_block
    with connection.cursor() as cursor:
        cursor.execute(
            "INSERT INTO restaurant_counter (name, value) VALUES (%s, 1) "
            "ON CONFLICT (name) DO UPDATE SET value = restaurant_counter.value + 1 RETURNING value",
            [name],
        )
        return cursor.fetchone()[0]
