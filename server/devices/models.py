"""Screens and devices in the restaurant that nobody signs in to."""

from django.db import models
from django.db.models import Q

from service.models import Photo, new_code


class CustomerScreen(models.Model):
    """The second screen at a till, turned to the guest. Whoever has its address sees what it shows, and nothing else."""

    name = models.CharField(max_length=60)
    code = models.CharField(max_length=32, unique=True, default=new_code)
    is_on = models.BooleanField(default=True)
    seen_at = models.DateTimeField(null=True)  # when the screen last asked
    shows = models.JSONField(default=dict)  # what the till last sent, see screens.py
    shown_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["name", "id"]

    def __str__(self):
        return self.name


class Clip(models.Model):
    """A short video. Kept in the database, so a backup has everything."""

    class Kind(models.TextChoices):
        MP4 = "mp4", "video/mp4"
        WEBM = "webm", "video/webm"

    code = models.CharField(max_length=64, primary_key=True)  # hash of the file
    kind = models.CharField(max_length=4, choices=Kind)
    size = models.PositiveIntegerField()
    data = models.BinaryField()


class Advert(models.Model):
    """A picture or a video for the customer screens while nobody orders."""

    photo = models.ForeignKey(Photo, null=True, on_delete=models.PROTECT, related_name="+")
    clip = models.ForeignKey(Clip, null=True, on_delete=models.PROTECT, related_name="+")
    text = models.CharField(max_length=120, blank=True)
    screen = models.ForeignKey(CustomerScreen, null=True, on_delete=models.CASCADE, related_name="adverts")  # empty: every screen
    first_day = models.DateField(null=True)
    last_day = models.DateField(null=True)
    seconds = models.PositiveSmallIntegerField(default=8)  # a video plays to its end
    position = models.PositiveSmallIntegerField(default=0)
    is_on = models.BooleanField(default=True)

    class Meta:
        ordering = ["position", "id"]
        constraints = [models.CheckConstraint(condition=Q(photo=None) ^ Q(clip=None), name="advert_is_one_thing")]
