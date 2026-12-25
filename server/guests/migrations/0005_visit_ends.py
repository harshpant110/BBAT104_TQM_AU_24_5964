from datetime import timedelta

from django.db import migrations, models
from django.utils import timezone


def guests_go_on(apps, schema_editor):
    """Guests who are at a table now can go on for four hours. Nobody comes back to an older visit."""
    Visit, now = apps.get_model("guests", "TableVisit"), timezone.now()
    Visit.objects.filter(order__status="open").update(open_until=now + timedelta(hours=4))
    Visit.objects.filter(open_until=None).update(open_until=now)


class Migration(migrations.Migration):
    dependencies = [("guests", "0004_tags_off_and_touches"), ("service", "0012_floors")]
    operations = [
        migrations.AddField("tablevisit", "open_until", models.DateTimeField(null=True)),
        migrations.RunPython(guests_go_on, migrations.RunPython.noop),
        migrations.AlterField("tablevisit", "open_until", models.DateTimeField()),
    ]
