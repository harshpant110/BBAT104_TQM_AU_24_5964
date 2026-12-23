from django.db import migrations

# What was declared before versions were kept becomes the first version. Nobody confirmed it, so it asks to be looked at.
# only_these_change comes from the second migration here, refuse_change from people.
FORWARD = """
CREATE TRIGGER statement_is_permanent BEFORE UPDATE OR DELETE ON stock_statement FOR EACH ROW EXECUTE FUNCTION only_these_change('option_id');
CREATE TRIGGER confirmation_is_permanent BEFORE UPDATE OR DELETE ON stock_confirmation FOR EACH ROW EXECUTE FUNCTION refuse_change();
"""
BACK = """
DROP TRIGGER statement_is_permanent ON stock_statement;
DROP TRIGGER confirmation_is_permanent ON stock_confirmation;
"""


def keep(apps, schema_editor):
    Statement, Restaurant = apps.get_model("stock", "Statement"), apps.get_model("restaurant", "Restaurant")
    found = set()
    for kind in ("dish", "option"):
        for thing in apps.get_model("service", kind.title()).objects.exclude(allergens=[]):
            found |= set(thing.allergens)
            Statement.objects.create(**{kind: thing}, name=thing.name, says=dict.fromkeys(thing.allergens, "contains"), source="check")
    if found:
        Restaurant.objects.update(allergens=sorted(found), allergen_source="What was declared before")


class Migration(migrations.Migration):
    dependencies = [("stock", "0003_allergen_statements"), ("restaurant", "0014_allergen_list"), ("service", "0007_may_contain")]
    operations = [migrations.RunPython(keep, migrations.RunPython.noop), migrations.RunSQL(FORWARD, BACK)]
