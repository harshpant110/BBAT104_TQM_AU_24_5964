from datetime import timedelta

from django.utils import timezone

from .models import Attempt

WINDOW = timedelta(minutes=15)


def too_many(key, limit):
    return Attempt.objects.filter(key=key, at__gte=timezone.now() - WINDOW).count() >= limit


def count(*keys):
    Attempt.objects.filter(at__lt=timezone.now() - WINDOW).delete()
    Attempt.objects.bulk_create(Attempt(key=key) for key in keys)


def forget(key):
    Attempt.objects.filter(key=key).delete()
