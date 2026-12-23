"""When the restaurant is open. Closures win over special days, and special days win over the weekly hours."""

from datetime import datetime, time, timedelta

from django.utils import timezone

from .models import Closure, Restaurant, SpecialDay


class Hours:
    """The opening hours around some days, read from the database once."""

    def __init__(self, first, last):
        first, last = first - timedelta(days=1), last + timedelta(days=1)  # a night may run into the next day
        self.weekly = Restaurant.current().opening_hours
        self.special = {row.day: row for row in SpecialDay.objects.filter(day__range=(first, last))}
        self.closures = list(Closure.objects.filter(first__lte=last, last__gte=first))

    def closure(self, day):
        return next((c for c in self.closures if c.first <= day <= c.last), None)

    def slots(self, day):
        """The day's hours as written: [["11:00", "15:00"], ...]."""
        if self.closure(day):
            return []
        return self.special[day].hours if day in self.special else self.weekly[day.weekday()]

    def note(self, day):
        rule = self.closure(day) or self.special.get(day)
        return rule.note if rule else ""

    def periods(self, day):
        """The same as moments. A period that closes after midnight belongs to the day it opened."""
        found = []
        for opens, closes in self.slots(day):
            start, end = at(day, opens), at(day, closes)
            found.append((start, end if end > start else at(day + timedelta(days=1), closes)))
        return found

    def open_period(self, moment):
        day = timezone.localtime(moment).date()
        for start, end in [*self.periods(day - timedelta(days=1)), *self.periods(day)]:
            if start <= moment < end:
                return start, end
        return None


def at(day, clock):
    return timezone.make_aware(datetime.combine(day, time.fromisoformat(clock)))


def now_open():
    """The period that is running now, or None."""
    now = timezone.now()
    today = timezone.localdate()
    return Hours(today, today).open_period(now)


def has_any():
    """Whether any opening hours are filled in at all."""
    return any(Restaurant.current().opening_hours) or SpecialDay.objects.exclude(hours=[]).filter(day__gte=timezone.localdate()).exists()


def overlap(slots):
    """Whether two periods of one day run into each other. A period may end after midnight."""
    minutes = []
    for opens, closes in slots:
        start, end = (int(clock[:2]) * 60 + int(clock[3:]) for clock in (opens, closes))
        minutes.append((start, end if end > start else end + 1440))
    minutes.sort()
    return any(a[1] > b[0] for a, b in zip(minutes, minutes[1:], strict=False))
