from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("service", "0015_order_by_guest"),
    ]

    operations = [
        migrations.AddField(
            model_name="dish",
            name="photo_asset",
            field=models.CharField(blank=True, max_length=120),
        ),
    ]
