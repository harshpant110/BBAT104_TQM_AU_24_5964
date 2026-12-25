import uuid

from django.db import models

from people.models import Staff
from service.models import new_code


class Key(models.Model):
    """Lets other software in, for the things the Owner chose."""

    name = models.CharField(max_length=40)
    rights = models.JSONField(default=list)  # of RIGHTS in keys.py
    secret_hash = models.CharField(max_length=64, unique=True)
    ending = models.CharField(max_length=4)  # the last letters, to tell two keys apart
    ends_on = models.DateField()
    is_on = models.BooleanField(default=True)
    made_by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    made_at = models.DateTimeField(auto_now_add=True)
    used_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.name


class PersonalKey(models.Model):
    """Lets a program, such as an AI assistant, work here as one of the staff, with exactly their rights."""

    person = models.ForeignKey(Staff, on_delete=models.CASCADE, related_name="+")
    name = models.CharField(max_length=40)
    secret_hash = models.CharField(max_length=64, unique=True)
    ending = models.CharField(max_length=4)
    made_at = models.DateTimeField(auto_now_add=True)
    used_at = models.DateTimeField(null=True)
    revoked_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.name


class Address(models.Model):
    """Another system that is told what happens here."""

    name = models.CharField(max_length=40, blank=True)  # what it is for
    url = models.CharField(max_length=300)
    secret = models.TextField()  # signs the messages; locked
    events = models.JSONField(default=list)  # of EVENTS in messages.py
    is_on = models.BooleanField(default=True)
    made_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.name or self.url[:160]


class Message(models.Model):
    """One thing one system is told. Each thing is told once, however often sending it is tried."""

    address = models.ForeignKey(Address, on_delete=models.CASCADE, related_name="messages")
    uid = models.UUIDField(unique=True, default=uuid.uuid4)
    event = models.CharField(max_length=20)
    subject = models.BigIntegerField(null=True)  # the order or the booking; empty: a test
    body = models.TextField(blank=True)
    made_at = models.DateTimeField(auto_now_add=True)
    tries = models.PositiveSmallIntegerField(default=0)
    next_at = models.DateTimeField(null=True)  # empty: arrived, given up, or never meant to be sent
    arrived_at = models.DateTimeField(null=True)
    answer = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["next_at"])]
        constraints = [models.UniqueConstraint(fields=["address", "event", "subject"], name="system_told_once")]


class Platform(models.Model):
    """A delivery app, or the program between it and us, that brings orders."""

    name = models.CharField(max_length=40, unique=True)
    code = models.CharField(max_length=32, unique=True, default=new_code)  # in the address it sends to
    secret = models.TextField()  # it signs with this; locked
    pays_gst = models.BooleanField(default=True)  # on restaurant service, section 9(5) of the CGST Act
    is_on = models.BooleanField(default=True)
    made_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.name


class NotTaken(models.Model):
    """An order we could not take, so that somebody calls the app instead of a guest waiting for nothing."""

    platform = models.ForeignKey(Platform, on_delete=models.CASCADE, related_name="not_taken")
    number = models.CharField(max_length=40)
    why = models.CharField(max_length=300)
    at = models.DateTimeField(auto_now=True)
    is_seen = models.BooleanField(default=False)

    class Meta:
        ordering = ["-at"]
        constraints = [models.UniqueConstraint(fields=["platform", "number"], name="not_taken_once")]
