from django.db import migrations


def grant(apps, schema_editor):
    apps.get_model("people", "RoleGrant").objects.create(role="manager", permission="manage_devices")


def take_back(apps, schema_editor):
    apps.get_model("people", "RoleGrant").objects.filter(permission="manage_devices").delete()


class Migration(migrations.Migration):
    dependencies = [("people", "0011_two_step_and_shared_devices")]
    operations = [migrations.RunPython(grant, take_back)]
