from django.db import migrations

GRANTS = {"owner": ["see_profit", "export_reports"], "manager": ["record_expenses"], "cashier": ["record_expenses"]}


def grant(apps, schema_editor):
    RoleGrant = apps.get_model("people", "RoleGrant")
    RoleGrant.objects.bulk_create(RoleGrant(role=role, permission=code) for role, codes in GRANTS.items() for code in codes)


def take_back(apps, schema_editor):
    for role, codes in GRANTS.items():
        apps.get_model("people", "RoleGrant").objects.filter(role=role, permission__in=codes).delete()


class Migration(migrations.Migration):
    dependencies = [("people", "0006_stock_grants")]
    operations = [migrations.RunPython(grant, take_back)]
