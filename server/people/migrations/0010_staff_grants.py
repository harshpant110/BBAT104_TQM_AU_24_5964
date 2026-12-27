from django.db import migrations

EVERYBODY = ["keep_time"]
GRANTS = {
    "owner": ["plan_staff", "pay_wages"],
    "manager": ["keep_time", "plan_staff"],
    "cashier": EVERYBODY,
    "waiter": EVERYBODY,
    "chef": EVERYBODY,
    "kitchen": EVERYBODY,
}


def grant(apps, schema_editor):
    RoleGrant = apps.get_model("people", "RoleGrant")
    RoleGrant.objects.bulk_create(RoleGrant(role=role, permission=code) for role, codes in GRANTS.items() for code in codes)


def take_back(apps, schema_editor):
    for role, codes in GRANTS.items():
        apps.get_model("people", "RoleGrant").objects.filter(role=role, permission__in=codes).delete()


class Migration(migrations.Migration):
    dependencies = [("people", "0009_departments_and_own_rights")]
    operations = [migrations.RunPython(grant, take_back)]
