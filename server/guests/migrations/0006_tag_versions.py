import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("guests", "0005_visit_ends")]
    operations = [
        migrations.AddField("tag", "key_version", models.PositiveSmallIntegerField(default=1)),
        migrations.AddField(
            "tag", "replaces", models.ForeignKey("guests.tag", null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="+")
        ),
    ]
