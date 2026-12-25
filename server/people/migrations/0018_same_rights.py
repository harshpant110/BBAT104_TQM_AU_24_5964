from django.db import migrations

# As in the system this one stands next to: the Owner sets up devices and service, and a Cashier only reads the calendar of bookings.
GIVEN = ["manage_devices", "edit_service_settings"]


def change(apps, schema_editor):
    RoleGrant = apps.get_model("people", "RoleGrant")
    RoleGrant.objects.bulk_create([RoleGrant(role="owner", permission=code) for code in GIVEN], ignore_conflicts=True)
    RoleGrant.objects.filter(role="cashier", permission="manage_bookings").delete()


def change_back(apps, schema_editor):
    RoleGrant = apps.get_model("people", "RoleGrant")
    RoleGrant.objects.filter(role="owner", permission__in=GIVEN).delete()
    RoleGrant.objects.bulk_create([RoleGrant(role="cashier", permission="manage_bookings")], ignore_conflicts=True)


class Migration(migrations.Migration):
    dependencies = [("people", "0017_theme")]
    operations = [migrations.RunPython(change, change_back)]
