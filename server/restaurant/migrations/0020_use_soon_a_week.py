from django.db import migrations, models


def a_week(apps, _):
    # 3 was the old default, not a choice anyone made: the list now covers the coming week.
    apps.get_model("restaurant", "Restaurant").objects.filter(use_soon_days=3).update(use_soon_days=7)


class Migration(migrations.Migration):
    dependencies = [("restaurant", "0019_allergens_switch")]

    operations = [
        migrations.AlterField("restaurant", "use_soon_days", models.PositiveSmallIntegerField(default=7)),
        migrations.RunPython(a_week, migrations.RunPython.noop),
    ]
