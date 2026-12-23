from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("restaurant", "0002_settings_counters_backups")]
    # See restroflow/pulse.py. It starts at 1 and "used", so the first change already moves it.
    operations = [migrations.RunSQL("CREATE SEQUENCE pulse; SELECT setval('pulse', 1, true);", "DROP SEQUENCE pulse;")]
