from django.db import migrations

# The permissions each role starts with. Later stages add their own in their own migrations.
STARTING_GRANTS = [
    ("owner", "manage_team"),
    ("owner", "edit_roles"),
    ("owner", "edit_restaurant"),
    ("owner", "view_audit_log"),
    ("manager", "manage_team"),
]


def grant(apps, schema_editor):
    RoleGrant = apps.get_model("people", "RoleGrant")
    RoleGrant.objects.bulk_create(RoleGrant(role=role, permission=code) for role, code in STARTING_GRANTS)


class Migration(migrations.Migration):
    dependencies = [("people", "0001_initial")]

    operations = [
        migrations.RunPython(grant, migrations.RunPython.noop),
        migrations.RunSQL(
            """
            CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                RAISE EXCEPTION '% rows cannot be changed or deleted', TG_TABLE_NAME;
            END $$;
            CREATE TRIGGER audit_is_permanent BEFORE UPDATE OR DELETE ON people_auditentry
                FOR EACH ROW EXECUTE FUNCTION refuse_change();
            """,
            """
            DROP TRIGGER audit_is_permanent ON people_auditentry;
            DROP FUNCTION refuse_change();
            """,
        ),
    ]
