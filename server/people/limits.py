from datetime import timedelta

from django.utils import timezone

from .models import Attempt

WINDOW = timedelta(minutes=15)


LONGEST = timedelta(hours=1)


def too_many(key, limit, window=WINDOW):
    return Attempt.objects.filter(key=key, at__gte=timezone.now() - window).count() >= limit


def count(*keys):
    Attempt.objects.filter(at__lt=timezone.now() - LONGEST).delete()
    Attempt.objects.bulk_create(Attempt(key=key) for key in keys)


def forget(key):
    Attempt.objects.filter(key=key).delete()
