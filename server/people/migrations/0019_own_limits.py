from django.db import migrations, models


def empty(apps, _):
    # 0 was what every new account started with. Now the limit of the restaurant holds until the Owner sets a lower one.
    apps.get_model("people", "Staff").objects.filter(discount_percent_limit=0).update(discount_percent_limit=None)


def zero(apps, _):
    apps.get_model("people", "Staff").objects.filter(discount_percent_limit=None).update(discount_percent_limit=0)


class Migration(migrations.Migration):
    dependencies = [("people", "0018_same_rights")]
    operations = [
        migrations.AlterField("staff", "discount_percent_limit", models.DecimalField(decimal_places=2, max_digits=5, null=True)),
        migrations.RunPython(empty, zero),
        migrations.AddField("persongrant", "reason", models.CharField(blank=True, default="", max_length=200), preserve_default=False),
    ]
