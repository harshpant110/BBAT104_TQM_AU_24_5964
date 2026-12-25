from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("restaurant", "0017_backup_days")]

    operations = [migrations.AddField("restaurant", "fast_kitchen", models.BooleanField(default=False))]
