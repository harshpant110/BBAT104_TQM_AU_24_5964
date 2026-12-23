from django.db import migrations

GRANTS = {
    "owner": ["watch_service", "approve_requests", "see_sales", "edit_money_rules"],
    "manager": [
        "watch_service", "take_orders", "manage_orders", "manage_tables", "manage_menu", "mark_availability", "edit_service_settings",
        "give_discounts", "give_refunds", "cancel_bills", "approve_requests", "close_day", "see_sales",
    ],
    "cashier": ["watch_service", "take_orders", "take_payments", "give_discounts", "give_refunds"],
    "waiter": ["take_orders"],
    "chef": ["work_kitchen", "mark_availability"],
    "kitchen": ["work_kitchen", "mark_availability"],
}  # fmt: skip


def grant(apps, schema_editor):
    RoleGrant = apps.get_model("people", "RoleGrant")
    RoleGrant.objects.bulk_create(RoleGrant(role=role, permission=code) for role, codes in GRANTS.items() for code in codes)


def take_back(apps, schema_editor):
    for role, codes in GRANTS.items():
        apps.get_model("people", "RoleGrant").objects.filter(role=role, permission__in=codes).delete()


class Migration(migrations.Migration):
    dependencies = [("people", "0003_limits_and_emergency_access")]
    operations = [migrations.RunPython(grant, take_back)]
