from django.db import migrations

FORWARD = """
ALTER TABLE staffing_payrun ADD CONSTRAINT days_in_one_run EXCLUDE USING gist (daterange(since, until, '[]') WITH &&);

CREATE FUNCTION guard_pay_run() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'Finished wages cannot be deleted'; END IF;
        RETURN OLD;
    END IF;
    IF OLD.status = 'paid' THEN RAISE EXCEPTION 'Paid wages cannot be changed'; END IF;
    IF OLD.status <> 'draft' AND (NEW.since, NEW.until, NEW.tips, NEW.corrections) IS DISTINCT FROM (OLD.since, OLD.until, OLD.tips, OLD.corrections) THEN
        RAISE EXCEPTION 'Only a draft of wages can be changed';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'paid' THEN RAISE EXCEPTION 'Wages are finished before they are paid'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER pay_run_is_guarded BEFORE UPDATE OR DELETE ON staffing_payrun FOR EACH ROW EXECUTE FUNCTION guard_pay_run();

CREATE FUNCTION guard_pay_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'A line of finished wages cannot be changed'; END IF;
    IF (SELECT status FROM staffing_payrun WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.run_id ELSE NEW.run_id END) = 'paid' THEN
        RAISE EXCEPTION 'Paid wages cannot be changed';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER pay_line_is_guarded BEFORE INSERT OR UPDATE OR DELETE ON staffing_payline FOR EACH ROW EXECUTE FUNCTION guard_pay_line();

-- The times that wages were worked out from stay as they were.
CREATE FUNCTION guard_paid_times() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM staffing_payrun WHERE status <> 'draft'
        AND ((TG_OP <> 'INSERT' AND OLD.day BETWEEN since AND until) OR (TG_OP <> 'DELETE' AND NEW.day BETWEEN since AND until))) THEN
        RAISE EXCEPTION 'The wages of this day are finished';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER stint_of_finished_wages BEFORE INSERT OR UPDATE OR DELETE ON staffing_stint FOR EACH ROW EXECUTE FUNCTION guard_paid_times();
CREATE TRIGGER planned_of_finished_wages BEFORE INSERT OR UPDATE OR DELETE ON staffing_planned FOR EACH ROW EXECUTE FUNCTION guard_paid_times();
"""
BACK = """
DROP TRIGGER stint_of_finished_wages ON staffing_stint;
DROP TRIGGER planned_of_finished_wages ON staffing_planned;
DROP TRIGGER pay_line_is_guarded ON staffing_payline;
DROP TRIGGER pay_run_is_guarded ON staffing_payrun;
DROP FUNCTION guard_paid_times();
DROP FUNCTION guard_pay_line();
DROP FUNCTION guard_pay_run();
ALTER TABLE staffing_payrun DROP CONSTRAINT days_in_one_run;
"""


class Migration(migrations.Migration):
    dependencies = [("staffing", "0001_times_and_wages")]
    operations = [migrations.RunSQL(FORWARD, BACK)]
