from django.db import models

from people.models import Staff


class ReportMail(models.Model):
    """A report that goes out by itself. It holds what the person who set it up may see, and stops when they no longer may."""

    class Every(models.TextChoices):
        DAY = "day", "Every day, about the day before"
        WEEK = "week", "Every Monday, about the week before"
        MONTH = "month", "On the 1st, about the month before"

    class Kind(models.TextChoices):
        PDF = "pdf", "PDF"
        XLSX = "xlsx", "Excel"
        CSV = "csv", "CSV"

    report = models.CharField(max_length=20)  # a code in the catalog
    every = models.CharField(max_length=5, choices=Every)
    kind = models.CharField(max_length=4, choices=Kind)
    addresses = models.JSONField()
    by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    is_on = models.BooleanField(default=True)
    sent_until = models.DateField()  # the last day a mail was about, so each period goes out once
    sent_at = models.DateTimeField(null=True)
    tried_at = models.DateTimeField(null=True)
    problem = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["id"]


class SeenAlert(models.Model):
    """Something unusual the Owner has looked at. It does not come up again."""

    key = models.CharField(max_length=80, unique=True)
    by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    at = models.DateTimeField(auto_now_add=True)
