from django.db import migrations, models


def on_with_a_list(apps, _):
    apps.get_model("restaurant", "Restaurant").objects.exclude(allergens=[]).update(allergens_on=True)


class Migration(migrations.Migration):
    dependencies = [("restaurant", "0018_fast_kitchen")]

    operations = [
        migrations.AddField("restaurant", "allergens_on", models.BooleanField(default=False)),
        migrations.AddField("restaurant", "allergen_names", models.JSONField(default=dict)),
        migrations.AlterField("restaurant", "allergen_source", models.CharField(blank=True, max_length=2000)),
        migrations.RunPython(on_with_a_list, migrations.RunPython.noop),
    ]
