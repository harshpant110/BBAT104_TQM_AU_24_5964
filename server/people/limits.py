from datetime import timedelta

from django.db import connection, transaction
from django.utils import timezone

from .models import Attempt

WINDOW = timedelta(minutes=15)
LONGEST = timedelta(hours=1)


@transaction.atomic
def take(*rules, window=WINDOW):
    """Counts a try before anybody looks at it, so that many at the same moment cannot slip past the limit together.

    Each rule is a key and how many tries it has. Returns None when there were too many already. What turns out to be right is given back.
    """
    with connection.cursor() as cursor:
        for key, _ in sorted(rules):  # always in the same order, so two of them never wait for each other
            cursor.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [key])
    if any(Attempt.objects.filter(key=key, at__gte=timezone.now() - window).count() >= limit for key, limit in rules):
        return None
    Attempt.objects.filter(at__lt=timezone.now() - LONGEST).delete()
    return Attempt.objects.bulk_create(Attempt(key=key) for key, _ in rules)


def give_back(tries):
    Attempt.objects.filter(pk__in=[one.pk for one in tries or ()]).delete()


def forget(key):
    Attempt.objects.filter(key=key).delete()
