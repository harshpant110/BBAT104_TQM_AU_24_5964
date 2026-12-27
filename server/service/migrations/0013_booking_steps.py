"""A booking may wait for its table, and a visit that is over is completed."""

from datetime import timedelta

import django.db.models.deletion
from django.db import migrations, models
from django.db.models import Q
from django.utils import timezone

TODAY = timedelta(hours=18)


def finish(apps, schema_editor):
    """Guests who came and left were kept as arrived until now."""
    seated = apps.get_model("service", "Booking").objects.filter(status="seated")
    over = Q(order=None, starts_at__lt=timezone.now() - TODAY) | (Q(order__isnull=False) & ~Q(order__status="open"))
    seated.filter(pk__in=seated.filter(over).values("pk")).update(status="completed")


def unfinish(apps, schema_editor):
    apps.get_model("service", "Booking").objects.filter(status="completed").update(status="seated")


class Migration(migrations.Migration):
    dependencies = [("service", "0012_floors")]

    operations = [
        migrations.AlterField(
            "booking",
            "status",
            models.CharField(
                choices=[
                    ("asked", "Reserved"),
                    ("confirmed", "Confirmed"),
                    ("seated", "Arrived"),
                    ("completed", "Completed"),
                    ("no_show", "No show"),
                    ("cancelled", "Cancelled"),
                    ("declined", "Cancelled"),
                ],
                max_length=10,
            ),  # fmt: skip
        ),
        migrations.AlterField(
            "booking", "table", models.ForeignKey(null=True, on_delete=django.db.models.deletion.PROTECT, related_name="bookings", to="service.table")
        ),
        migrations.RunPython(finish, unfinish),
    ]
