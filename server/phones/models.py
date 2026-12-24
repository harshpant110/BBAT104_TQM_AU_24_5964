from django.db import models
from django.db.models.functions import Now

from people.models import Staff


class Phone(models.Model):
    """A phone, tablet or computer on which somebody of the staff signed in. A cookie on it holds its key."""

    key_hash = models.CharField(max_length=64, unique=True)
    name = models.CharField(max_length=60)  # as its browser describes it
    person = models.ForeignKey(Staff, on_delete=models.CASCADE, related_name="phones")  # who signed in last
    first_at = models.DateTimeField(db_default=Now())
    seen_at = models.DateTimeField()
    blocked_at = models.DateTimeField(null=True)
    blocked_by = models.ForeignKey(Staff, on_delete=models.PROTECT, null=True, related_name="+")
    # Where its messages go, as its browser gave it. Without an endpoint nobody asked for them.
    endpoint = models.CharField(max_length=1000, blank=True)
    p256dh = models.CharField(max_length=100, blank=True)
    auth = models.CharField(max_length=40, blank=True)
    proof = models.CharField(max_length=128, blank=True)  # changes with the password, so a new password also ends the messages

    # What this device says about work it kept while it had no connection.
    waits = models.PositiveSmallIntegerField(default=0)
    trouble = models.CharField(max_length=300, blank=True)
    told_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-seen_at", "id"]


class SenderKey(models.Model):
    """Signs our messages to phones. There is one row, made when the first phone asks for messages."""

    secret = models.TextField()  # locked
