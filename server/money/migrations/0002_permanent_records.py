from django.db import migrations

PERMANENT = ["payment", "refund", "cashmove"]  # never edited, never deleted
WITH_THE_BILL = ["billline", "billtax"]  # written while the bill is a draft, permanent afterwards

FORWARD = """
CREATE FUNCTION guard_bill() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE may_change text[] := ARRAY['status', 'cancelled_at', 'cancelled_by_id', 'cancel_reason', 'cashier_id'];
BEGIN
    IF OLD.status = 'draft' THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;
    IF TG_OP = 'DELETE' OR to_jsonb(NEW) - may_change IS DISTINCT FROM to_jsonb(OLD) - may_change THEN
        RAISE EXCEPTION 'An issued bill cannot be changed or deleted';
    END IF;
    IF OLD.status = 'cancelled' OR NEW.status NOT IN ('issued', 'cancelled') THEN
        RAISE EXCEPTION 'A bill can only go from issued to cancelled';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER bill_is_permanent BEFORE UPDATE OR DELETE ON money_bill FOR EACH ROW EXECUTE FUNCTION guard_bill();

CREATE FUNCTION guard_bill_parts() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent bigint := CASE WHEN TG_OP = 'DELETE' THEN OLD.bill_id ELSE NEW.bill_id END;
BEGIN
    IF (SELECT status FROM money_bill WHERE id = parent) <> 'draft' THEN
        RAISE EXCEPTION 'An issued bill cannot be changed';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER discount_is_permanent BEFORE INSERT OR UPDATE OR DELETE ON money_discount
    FOR EACH ROW EXECUTE FUNCTION guard_bill_parts();

CREATE FUNCTION guard_till_count() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE review text[] := ARRAY['is_approved', 'reviewed_by_id', 'reviewed_at', 'review_note'];
BEGIN
    IF TG_OP = 'DELETE' OR OLD.is_approved IS NOT NULL OR to_jsonb(NEW) - review IS DISTINCT FROM to_jsonb(OLD) - review THEN
        RAISE EXCEPTION 'A till count cannot be changed or deleted';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER count_is_permanent BEFORE UPDATE OR DELETE ON money_tillcount FOR EACH ROW EXECUTE FUNCTION guard_till_count();

CREATE FUNCTION guard_day_close() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE reopening text[] := ARRAY['reopened_at', 'reopened_by_id', 'reopen_reason'];
BEGIN
    IF TG_OP = 'DELETE' OR OLD.reopened_at IS NOT NULL OR to_jsonb(NEW) - reopening IS DISTINCT FROM to_jsonb(OLD) - reopening THEN
        RAISE EXCEPTION 'A closed day cannot be changed or deleted';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER close_is_permanent BEFORE UPDATE OR DELETE ON money_dayclose FOR EACH ROW EXECUTE FUNCTION guard_day_close();
""" + "".join(
    f"CREATE TRIGGER {t}_is_permanent BEFORE UPDATE OR DELETE ON money_{t} FOR EACH ROW EXECUTE FUNCTION refuse_change();"
    for t in PERMANENT + WITH_THE_BILL
) + "".join(
    f"CREATE TRIGGER {t}_belongs_to_draft BEFORE INSERT ON money_{t} FOR EACH ROW EXECUTE FUNCTION guard_bill_parts();"
    for t in WITH_THE_BILL
)  # fmt: skip

BACKWARD = "".join(f"DROP TRIGGER {t}_is_permanent ON money_{t};" for t in PERMANENT + WITH_THE_BILL) + """
DROP TRIGGER billline_belongs_to_draft ON money_billline;
DROP TRIGGER billtax_belongs_to_draft ON money_billtax;
DROP TRIGGER bill_is_permanent ON money_bill;
DROP TRIGGER discount_is_permanent ON money_discount;
DROP TRIGGER count_is_permanent ON money_tillcount;
DROP TRIGGER close_is_permanent ON money_dayclose;
DROP FUNCTION guard_bill(), guard_bill_parts(), guard_till_count(), guard_day_close();
"""  # fmt: skip


class Migration(migrations.Migration):
    dependencies = [("money", "0001_bills_and_tills"), ("people", "0002_starting_data")]
    operations = [migrations.RunSQL(FORWARD, BACKWARD)]
