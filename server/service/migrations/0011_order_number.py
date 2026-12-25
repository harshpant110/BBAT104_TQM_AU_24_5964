from django.db import migrations, models


def count_orders(apps, schema_editor):
    """Every order so far gets its day and its place in that day, and the counters go on from there."""
    with schema_editor.connection.cursor() as cursor:
        cursor.execute(
            "UPDATE service_order SET number = to_char(day, 'YYYYMMDD') || '-' || lpad(n::text, greatest(4, length(n::text)), '0') "
            "FROM (SELECT id AS pk, row_number() OVER (PARTITION BY day ORDER BY id) AS n FROM service_order) AS counted WHERE pk = service_order.id"
        )
        cursor.execute("INSERT INTO restaurant_counter (name, value) SELECT 'order ' || day, count(*) FROM service_order GROUP BY day")


def forget(apps, schema_editor):
    with schema_editor.connection.cursor() as cursor:
        cursor.execute("DELETE FROM restaurant_counter WHERE name LIKE 'order %'")


class Migration(migrations.Migration):
    dependencies = [("service", "0010_chosen_beforehand"), ("restaurant", "0002_settings_counters_backups")]
    operations = [
        migrations.AddField("order", "number", models.CharField(default="", max_length=20), preserve_default=False),
        migrations.RunPython(count_orders, forget),
        migrations.AlterField("order", "number", models.CharField(max_length=20, unique=True)),
    ]
