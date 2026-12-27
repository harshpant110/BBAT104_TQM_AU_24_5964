"""Another time of day for this program, so that months of work can be written down as if they had happened."""

from contextlib import contextmanager

from django.apps import apps
from django.db.models.functions import Now
from django.utils import timezone


class Clock:
    """`timezone.now()` is whatever `at` says. Only while `pretending()` runs, and only in this program."""

    at = None


@contextmanager
def pretending():
    clock, real = Clock(), timezone.now
    clock.at = real()
    # Some columns take their time from the database, which knows only the real one.
    fields = [
        field
        for model in apps.get_models()
        for field in model._meta.concrete_fields
        if isinstance(field._db_default_expression, Now) and not field.has_default()
    ]
    before = [field.__dict__.get("_get_default") for field in fields]  # one clock can run inside another
    timezone.now = lambda: clock.at
    for field in fields:
        field.__dict__["_get_default"] = lambda: clock.at
    try:
        yield clock
    finally:
        timezone.now = real
        for field, was in zip(fields, before, strict=True):
            if was:
                field.__dict__["_get_default"] = was
            else:
                field.__dict__.pop("_get_default", None)
