from django.db import migrations

GRANTS = {"manager": ["see_customers", "manage_offers"], "cashier": ["see_customers"]}

# refuse_change and only_these_change come from the people and stock migrations.
FORWARD = """
CREATE TRIGGER move_is_permanent BEFORE UPDATE OR DELETE ON regulars_move FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER card_is_permanent BEFORE UPDATE OR DELETE ON regulars_giftcard FOR EACH ROW EXECUTE FUNCTION only_these_change('left', 'is_on', 'customer_id');
"""
BACK = """
DROP TRIGGER move_is_permanent ON regulars_move;
DROP TRIGGER card_is_permanent ON regulars_giftcard;
"""


def grant(apps, schema_editor):
    RoleGrant = apps.get_model("people", "RoleGrant")
    RoleGrant.objects.bulk_create(RoleGrant(role=role, permission=code) for role, codes in GRANTS.items() for code in codes)


def take_back(apps, schema_editor):
    for role, codes in GRANTS.items():
        apps.get_model("people", "RoleGrant").objects.filter(role=role, permission__in=codes).delete()


class Migration(migrations.Migration):
    dependencies = [("regulars", "0001_points_cards_and_letters"), ("stock", "0002_permanent_records"), ("people", "0010_staff_grants")]
    operations = [migrations.RunSQL(FORWARD, BACK), migrations.RunPython(grant, take_back)]
