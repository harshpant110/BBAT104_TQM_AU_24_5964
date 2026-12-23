from django.db import migrations

GRANTS = {
    "owner": ["see_stock"],
    "manager": ["see_stock", "record_stock", "manage_stock"],
    "chef": ["see_stock", "record_stock"],
    "kitchen": ["see_stock", "record_stock"],
}


def grant(apps, schema_editor):
    RoleGrant = apps.get_model("people", "RoleGrant")
    RoleGrant.objects.bulk_create(RoleGrant(role=role, permission=code) for role, codes in GRANTS.items() for code in codes)


def take_back(apps, schema_editor):
    for role, codes in GRANTS.items():
        apps.get_model("people", "RoleGrant").objects.filter(role=role, permission__in=codes).delete()


class Migration(migrations.Migration):
    dependencies = [("people", "0005_guest_grants")]
    operations = [migrations.RunPython(grant, take_back)]
