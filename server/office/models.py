"""Behind the scenes: machines and their services, papers, and each person's list of notes."""

from django.db import models
from django.db.models import Q
from django.db.models.functions import Now

from people.models import Staff


class Machine(models.Model):
    name = models.CharField(max_length=120)
    place = models.CharField(max_length=80, blank=True)
    service_days = models.PositiveSmallIntegerField(null=True)  # how often it needs a service; empty: never
    last_service = models.DateField(null=True)  # typed for a machine that was here before; newer ones are in Upkeep
    notes = models.CharField(max_length=500, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name", "id"]

    def __str__(self):
        return self.name


class Upkeep(models.Model):
    """One service of a machine."""

    machine = models.ForeignKey(Machine, on_delete=models.PROTECT, related_name="services")
    day = models.DateField()
    cost = models.PositiveIntegerField(default=0)  # paise, for looking back; the bill for it is an expense of its own
    remark = models.CharField(max_length=300, blank=True)
    by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    at = models.DateTimeField(db_default=Now())

    class Meta:
        ordering = ["-day", "-id"]


class Paper(models.Model):
    """An instruction, a contract, a recipe or a purchase paper: a text, files, or both."""

    class Kind(models.TextChoices):
        INSTRUCTIONS = "instructions", "Instructions"
        CONTRACT = "contract", "Contract"
        RECIPE = "recipe", "Recipe"
        PURCHASE = "purchase", "Purchase"
        OTHER = "other", "Other"

    title = models.CharField(max_length=160)
    kind = models.CharField(max_length=15, choices=Kind)
    text = models.TextField(blank=True)
    changed_by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    changed_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["title", "id"]

    def __str__(self):
        return self.title


class PaperFile(models.Model):
    """Kept in the database, so a backup has everything. The one without a paper is the GST certificate, for the Owner only."""

    paper = models.ForeignKey(Paper, null=True, on_delete=models.CASCADE, related_name="files")
    name = models.CharField(max_length=160)
    kind = models.CharField(max_length=4)  # one of papers.TYPES
    size = models.PositiveIntegerField()
    data = models.BinaryField()
    by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    at = models.DateTimeField(db_default=Now())

    class Meta:
        ordering = ["id"]
        constraints = [models.UniqueConstraint(models.Value(1), condition=Q(paper=None), name="one_gst_certificate")]


class Note(models.Model):
    """Something a person was told. It stays on their list after the thing itself is dealt with."""

    person = models.ForeignKey(Staff, on_delete=models.CASCADE, related_name="notes")
    key = models.CharField(max_length=120)  # the key of the alert, so nobody is told twice
    kind = models.CharField(max_length=20)
    text = models.CharField(max_length=400)
    to = models.CharField(max_length=160)
    at = models.DateTimeField(db_default=Now())
    read_at = models.DateTimeField(null=True)
    is_sent = models.BooleanField(default=False)  # to the phones of this person

    class Meta:
        ordering = ["-id"]
        constraints = [models.UniqueConstraint(fields=["person", "key"], name="told_once")]
