-- RestroFlow phase 9: per-person discount limits, item discounts, cash only inside an open till shift. Additive only.
ALTER TABLE "order_items" ADD COLUMN     "discountAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "restaurants" ADD COLUMN     "requireTillShiftForCash" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "users" ADD COLUMN     "discountLimitAmount" DECIMAL(12,2),
ADD COLUMN     "discountLimitPercent" DECIMAL(5,2);

-- Settlement summary frozen with each till count, covered by the immutability trigger.
ALTER TABLE "cashier_shift_submissions" ADD COLUMN "summary" JSONB;

CREATE OR REPLACE FUNCTION cashier_shift_submission_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'cashier shift submissions are permanent' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."shiftId", NEW."attempt", NEW."cashSales", NEW."cashRefunds", NEW."cashExpenses", NEW."pendingExpenses", NEW."summary",
      NEW."expectedCash", NEW."countedCash", NEW."variance", NEW."note", NEW."correctionReason",
      NEW."submittedById", NEW."submittedAt")
     IS DISTINCT FROM
     (OLD."shiftId", OLD."attempt", OLD."cashSales", OLD."cashRefunds", OLD."cashExpenses", OLD."pendingExpenses", OLD."summary",
      OLD."expectedCash", OLD."countedCash", OLD."variance", OLD."note", OLD."correctionReason",
      OLD."submittedById", OLD."submittedAt") THEN
    RAISE EXCEPTION 'a submitted cash count cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'SUBMITTED' AND (NEW."status", NEW."decidedById", NEW."decidedAt", NEW."decisionReason", NEW."investigationNote")
     IS DISTINCT FROM (OLD."status", OLD."decidedById", OLD."decidedAt", OLD."decisionReason", OLD."investigationNote") THEN
    RAISE EXCEPTION 'a decided cash count cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
