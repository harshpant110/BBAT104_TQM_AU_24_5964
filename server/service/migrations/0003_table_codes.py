import secrets

from django.db import migrations, models

import service.models


def give_codes(apps, schema_editor):
    """The migration before gave every existing table the same code. Each needs its own."""
    for table in apps.get_model("service", "Table").objects.all():
        table.code = secrets.token_urlsafe(9)
        table.save(update_fields=["code"])


class Migration(migrations.Migration):
    dependencies = [("service", "0002_guests_and_bookings")]
    operations = [
        migrations.RunPython(give_codes, migrations.RunPython.noop),
        migrations.AlterField("table", "code", models.CharField(default=service.models.new_table_code, max_length=20, unique=True)),
    ]
