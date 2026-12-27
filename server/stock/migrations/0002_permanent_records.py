from django.db import migrations

PERMANENT = ["move", "invoicepayment", "goneback", "gonebackline"]  # never edited, never deleted
# What may still change on a record that is otherwise permanent
MAY_CHANGE = {
    "sold": ["came_back"],
    "deliveryline": ["went_back"],
    "invoice": ["is_cancelled", "cancel_reason"],
    "delivery": ["invoice_id"],
}

FORWARD = """
CREATE FUNCTION only_these_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR to_jsonb(NEW) - TG_ARGV IS DISTINCT FROM to_jsonb(OLD) - TG_ARGV THEN
        RAISE EXCEPTION '% rows cannot be changed or deleted', TG_TABLE_NAME;
    END IF;
    RETURN NEW;
END $$;

CREATE FUNCTION guard_stock_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE may_change text[] := ARRAY['status', 'undone_by_id', 'undone_at', 'undone_why', 'look', 'looked_by_id', 'looked_at', 'look_note',
    'quality', 'grade', 'quality_note', 'checked_by_id', 'photo_id'];
BEGIN
    IF OLD.status = 'draft' THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;
    IF TG_OP = 'DELETE' OR to_jsonb(NEW) - may_change IS DISTINCT FROM to_jsonb(OLD) - may_change THEN
        RAISE EXCEPTION 'A posted stock entry cannot be changed or deleted';
    END IF;
    IF OLD.status = 'undone' OR NEW.status NOT IN ('posted', 'undone') THEN
        RAISE EXCEPTION 'A stock entry can only go from posted to undone';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER entry_is_permanent BEFORE UPDATE OR DELETE ON stock_entry FOR EACH ROW EXECUTE FUNCTION guard_stock_entry();

CREATE FUNCTION guard_stock_entry_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (SELECT status FROM stock_entry WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.entry_id ELSE NEW.entry_id END) <> 'draft' THEN
        RAISE EXCEPTION 'A posted stock entry cannot be changed';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER entryline_is_permanent BEFORE INSERT OR UPDATE OR DELETE ON stock_entryline FOR EACH ROW EXECUTE FUNCTION guard_stock_entry_line();
""" + "".join(
    f"CREATE TRIGGER {t}_is_permanent BEFORE UPDATE OR DELETE ON stock_{t} FOR EACH ROW EXECUTE FUNCTION refuse_change();" for t in PERMANENT
) + "".join(
    f"CREATE TRIGGER {t}_is_permanent BEFORE UPDATE OR DELETE ON stock_{t} FOR EACH ROW EXECUTE FUNCTION only_these_change({', '.join(map(repr, fields))});"
    for t, fields in MAY_CHANGE.items()
)  # fmt: skip

BACK = (
    "".join(f"DROP TRIGGER {t}_is_permanent ON stock_{t};" for t in ["entry", "entryline", *PERMANENT, *MAY_CHANGE])
    + """
DROP FUNCTION only_these_change();
DROP FUNCTION guard_stock_entry();
DROP FUNCTION guard_stock_entry_line();
"""
)


class Migration(migrations.Migration):
    dependencies = [("stock", "0001_items_recipes_and_buying"), ("people", "0002_starting_data")]
    operations = [migrations.RunSQL(FORWARD, BACK)]
