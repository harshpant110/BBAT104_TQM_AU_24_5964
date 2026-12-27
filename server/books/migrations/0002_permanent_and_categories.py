from django.db import migrations

CATEGORIES = [
    "Rent",
    "Electricity and water",
    "Gas",
    "Repairs",
    "Cleaning",
    "Transport",
    "Advertising",
    "Staff welfare",
    "Fees and licences",
    "Taxes paid",
    "Other",
]

# refuse_change and only_these_change come from the people and stock migrations.
FORWARD = """
CREATE TRIGGER boxentry_is_permanent BEFORE UPDATE OR DELETE ON books_boxentry FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER expense_is_permanent BEFORE UPDATE OR DELETE ON books_expense FOR EACH ROW
    EXECUTE FUNCTION only_these_change('status', 'approval_id', 'cash_move_id', 'voided_by_id', 'voided_at', 'void_reason');
"""
BACK = """
DROP TRIGGER boxentry_is_permanent ON books_boxentry;
DROP TRIGGER expense_is_permanent ON books_expense;
"""


def add_categories(apps, schema_editor):
    Category = apps.get_model("books", "Category")
    Category.objects.bulk_create(Category(name=name) for name in CATEGORIES)


class Migration(migrations.Migration):
    dependencies = [("books", "0001_expenses_and_bank"), ("stock", "0002_permanent_records")]
    operations = [migrations.RunSQL(FORWARD, BACK), migrations.RunPython(add_categories, migrations.RunPython.noop)]
