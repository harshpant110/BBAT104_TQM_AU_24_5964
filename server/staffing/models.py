"""Who works when, and what they are paid for it."""

from django.db import models
from django.db.models import F, Q
from django.utils import timezone

from money.models import Method


def staff(name="+", null=False):
    return models.ForeignKey("people.Staff", null=null, on_delete=models.PROTECT, related_name=name)


class Stint(models.Model):
    """From clocking in to clocking out. Times are never changed silently: every correction is in the audit log."""

    person = staff("stints")
    day = models.DateField()  # the working day it began on
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True)  # empty: they are in
    pause_since = models.DateTimeField(null=True)  # on a break right now
    paused = models.PositiveIntegerField(default=0)  # seconds of the breaks that are over
    note = models.CharField(max_length=300, blank=True)
    added_later = models.BooleanField(default=False)  # typed in afterwards, not clocked

    class Meta:
        ordering = ["-started_at"]
        indexes = [models.Index(fields=["person", "day"]), models.Index(fields=["day"])]
        constraints = [
            models.UniqueConstraint(fields=["person"], condition=Q(ended_at=None), name="in_once"),
            models.CheckConstraint(condition=Q(ended_at=None) | Q(ended_at__gt=F("started_at")), name="stint_ends_later"),
            models.CheckConstraint(condition=Q(ended_at=None) | Q(pause_since=None), name="no_break_after_the_end"),
        ]

    @property
    def seconds(self):
        """What counts as worked: breaks are taken off."""
        end = self.ended_at or self.pause_since or timezone.now()
        return max(0, round((end - self.started_at).total_seconds()) - self.paused)


class Planned(models.Model):
    """A shift the Manager planned."""

    person = staff("planned")
    day = models.DateField()
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    note = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["starts_at"]
        indexes = [models.Index(fields=["person", "starts_at"]), models.Index(fields=["day"])]
        constraints = [models.CheckConstraint(condition=Q(ends_at__gt=F("starts_at")), name="planned_ends_later")]


class Leave(models.Model):
    class Kind(models.TextChoices):
        YEARLY = "yearly", "Yearly leave"
        SICK = "sick", "Sick"
        UNPAID = "unpaid", "Unpaid"
        OTHER = "other", "Other"

    class Status(models.TextChoices):
        WAITING = "waiting", "Waiting"
        APPROVED = "approved", "Approved"
        REFUSED = "refused", "Refused"
        WITHDRAWN = "withdrawn", "Taken back"

    person = staff("leave")
    kind = models.CharField(max_length=10, choices=Kind)
    since = models.DateField()
    until = models.DateField()
    reason = models.CharField(max_length=300)
    status = models.CharField(max_length=10, choices=Status, default=Status.WAITING)
    asked_at = models.DateTimeField(auto_now_add=True)
    decided_by = staff(null=True)
    decided_at = models.DateTimeField(null=True)
    answer = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-id"]
        constraints = [
            models.CheckConstraint(condition=Q(until__gte=F("since")), name="leave_ends_later"),
            models.CheckConstraint(condition=~Q(decided_by=F("person")) | Q(status="withdrawn"), name="nobody_grants_own_leave"),
        ]


class Pay(models.Model):
    """What someone is paid. Only the Owner sees it."""

    class Kind(models.TextChoices):
        MONTH = "month", "Monthly"
        HOUR = "hour", "Hourly"

    person = models.OneToOneField("people.Staff", on_delete=models.CASCADE, related_name="pay")
    kind = models.CharField(max_length=5, choices=Kind)
    amount = models.PositiveBigIntegerField()  # paise for a month or an hour
    overtime_after = models.DecimalField(max_digits=4, decimal_places=2, null=True)  # hours a day; empty: no overtime
    overtime_factor = models.DecimalField(max_digits=3, decimal_places=2, default=1)
    grace_minutes = models.PositiveSmallIntegerField(null=True)  # later than this costs its part of the shift; empty: lateness costs nothing
    missed_costs = models.BooleanField(default=False)  # a planned shift nobody came to costs a day's pay
    gets_tips = models.BooleanField(default=True)
    since = models.DateField(null=True)  # employed from this day, and until that one; empty: always
    until = models.DateField(null=True)

    class Meta:
        constraints = [models.CheckConstraint(condition=Q(overtime_factor__gte=1, overtime_factor__lte=5), name="overtime_factor_1_to_5")]


class PayRun(models.Model):
    """The wages of some days. A draft is worked out fresh each time; the final one is written down and stays."""

    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        FINAL = "final", "Final"
        PAID = "paid", "Paid"

    class Tips(models.TextChoices):
        NONE = "", "Not with the wages"
        HOURS = "hours", "By hours worked"
        EQUAL = "equal", "The same for everyone who worked"

    class Way(models.TextChoices):
        CASH = "cash", Method.CASH.label
        BANK = "bank", Method.BANK.label
        UPI = "upi", Method.UPI.label
        OTHER = "other", Method.OTHER.label

    since = models.DateField()
    until = models.DateField()
    status = models.CharField(max_length=5, choices=Status, default=Status.DRAFT)
    tips = models.CharField(max_length=5, choices=Tips, blank=True)
    corrections = models.JSONField(default=dict)  # of a draft: {person id: {"amount": paise, "note": ...}}
    made_at = models.DateTimeField(auto_now_add=True)
    final_at = models.DateTimeField(null=True)
    paid_on = models.DateField(null=True)
    paid_at = models.DateTimeField(null=True)
    way = models.CharField(max_length=5, choices=Way, blank=True)
    reference = models.CharField(max_length=60, blank=True)

    class Meta:
        ordering = ["-since", "-id"]
        constraints = [models.CheckConstraint(condition=Q(until__gte=F("since")), name="run_ends_later")]

    def __str__(self):
        return f"Wages {self.since:%d %b %Y} to {self.until:%d %b %Y}"


class PayLine(models.Model):
    """What one person gets in a finished run, with everything it was worked out from."""

    run = models.ForeignKey(PayRun, on_delete=models.CASCADE, related_name="lines")
    person = staff("pay_lines")
    facts = models.JSONField()  # hours, days, rates: as they were
    base = models.PositiveBigIntegerField()
    overtime = models.PositiveBigIntegerField()
    unpaid = models.PositiveBigIntegerField()  # leave without pay, and missed shifts
    late = models.PositiveBigIntegerField()
    tips = models.PositiveBigIntegerField()
    correction = models.BigIntegerField()
    note = models.CharField(max_length=300, blank=True)
    total = models.PositiveBigIntegerField()

    class Meta:
        ordering = ["person__full_name", "person_id"]
        constraints = [
            models.UniqueConstraint(fields=["run", "person"], name="paid_once_a_run"),
            models.CheckConstraint(condition=Q(total=F("base") + F("overtime") - F("unpaid") - F("late") + F("tips") + F("correction")), name="pay_adds_up"),
        ]
