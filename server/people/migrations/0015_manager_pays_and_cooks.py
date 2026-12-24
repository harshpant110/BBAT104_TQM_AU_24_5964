from django.db import migrations

NEW = ["take_payments", "work_kitchen"]


def grant(apps, schema_editor):
    RoleGrant = apps.get_model("people", "RoleGrant")
    # The Owner may have given these already.
    RoleGrant.objects.bulk_create([RoleGrant(role="manager", permission=code) for code in NEW], ignore_conflicts=True)


def take_back(apps, schema_editor):
    apps.get_model("people", "RoleGrant").objects.filter(role="manager", permission__in=NEW).delete()


class Migration(migrations.Migration):
    dependencies = [("people", "0014_staff_language")]
    operations = [migrations.RunPython(grant, take_back)]
