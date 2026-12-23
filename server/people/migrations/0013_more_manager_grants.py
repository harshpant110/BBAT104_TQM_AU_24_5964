from django.db import migrations

NEW = ["confirm_allergens", "keep_papers"]


def grant(apps, schema_editor):
    RoleGrant = apps.get_model("people", "RoleGrant")
    RoleGrant.objects.bulk_create(RoleGrant(role="manager", permission=code) for code in NEW)


def take_back(apps, schema_editor):
    apps.get_model("people", "RoleGrant").objects.filter(permission__in=NEW).delete()


class Migration(migrations.Migration):
    dependencies = [("people", "0012_device_grants")]
    operations = [migrations.RunPython(grant, take_back)]
