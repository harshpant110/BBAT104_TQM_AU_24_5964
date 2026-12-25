from django.db import migrations

# As in the system this one stands next to: the Owner writes down expenses, keeps the box and counts the day too.
GIVEN = ["record_expenses", "close_day"]


def change(apps, schema_editor):
    RoleGrant = apps.get_model("people", "RoleGrant")
    RoleGrant.objects.bulk_create([RoleGrant(role="owner", permission=code) for code in GIVEN], ignore_conflicts=True)


def change_back(apps, schema_editor):
    apps.get_model("people", "RoleGrant").objects.filter(role="owner", permission__in=GIVEN).delete()


class Migration(migrations.Migration):
    dependencies = [("people", "0019_own_limits")]
    operations = [migrations.RunPython(change, change_back)]
