from django.db import migrations, models


def twenty(apps, _):
    apps.get_model("restaurant", "Restaurant").objects.filter(most_discount_percent=None).update(most_discount_percent=20)


class Migration(migrations.Migration):
    dependencies = [("restaurant", "0020_use_soon_a_week")]
    operations = [
        migrations.RunPython(twenty, migrations.RunPython.noop),
        migrations.AlterField("restaurant", "most_discount_percent", models.DecimalField(decimal_places=2, default=20, max_digits=5)),
    ]
