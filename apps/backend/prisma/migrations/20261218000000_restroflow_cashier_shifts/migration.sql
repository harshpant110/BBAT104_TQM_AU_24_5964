-- RestroFlow phase 8: cashier shift closing with Manager approval.
-- Additive only: two new tables and an enum; no existing table or row changes.


-- CreateEnum
CREATE TYPE "CashierShiftStatus" AS ENUM ('OPEN', 'SUBMITTED', 'REJECTED', 'APPROVED');

-- CreateTable
CREATE TABLE "cashier_shifts" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "cashierId" TEXT NOT NULL,
    "status" "CashierShiftStatus" NOT NULL DEFAULT 'OPEN',
    "openingFloat" DECIMAL(12,2) NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cashier_shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cashier_shift_submissions" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "cashSales" DECIMAL(12,2) NOT NULL,
    "cashRefunds" DECIMAL(12,2) NOT NULL,
    "cashExpenses" DECIMAL(12,2) NOT NULL,
    "pendingExpenses" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "expectedCash" DECIMAL(12,2) NOT NULL,
    "countedCash" DECIMAL(12,2) NOT NULL,
    "variance" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "correctionReason" TEXT,
    "submittedById" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "CashierShiftStatus" NOT NULL DEFAULT 'SUBMITTED',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionReason" TEXT,
    "investigationNote" TEXT,

    CONSTRAINT "cashier_shift_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cashier_shifts_branchId_status_idx" ON "cashier_shifts"("branchId", "status");

-- CreateIndex
CREATE INDEX "cashier_shifts_cashierId_openedAt_idx" ON "cashier_shifts"("cashierId", "openedAt");

-- CreateIndex
CREATE UNIQUE INDEX "cashier_shift_submissions_shiftId_attempt_key" ON "cashier_shift_submissions"("shiftId", "attempt");

-- AddForeignKey
ALTER TABLE "cashier_shifts" ADD CONSTRAINT "cashier_shifts_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashier_shifts" ADD CONSTRAINT "cashier_shifts_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashier_shift_submissions" ADD CONSTRAINT "cashier_shift_submissions_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "cashier_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- At most one OPEN shift per cashier (a cashier has one drawer at a time).
CREATE UNIQUE INDEX "cashier_shifts_one_open_per_cashier" ON "cashier_shifts"("cashierId") WHERE "status" = 'OPEN';

-- Financial history is append-only: a submission's counted figures never
-- change, its decision is written once, and neither table loses rows.
CREATE OR REPLACE FUNCTION cashier_shift_submission_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'cashier shift submissions are permanent' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."shiftId", NEW."attempt", NEW."cashSales", NEW."cashRefunds", NEW."cashExpenses", NEW."pendingExpenses",
      NEW."expectedCash", NEW."countedCash", NEW."variance", NEW."note", NEW."correctionReason",
      NEW."submittedById", NEW."submittedAt")
     IS DISTINCT FROM
     (OLD."shiftId", OLD."attempt", OLD."cashSales", OLD."cashRefunds", OLD."cashExpenses", OLD."pendingExpenses",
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

CREATE TRIGGER cashier_shift_submission_immutable
BEFORE UPDATE OR DELETE ON "cashier_shift_submissions"
FOR EACH ROW EXECUTE FUNCTION cashier_shift_submission_immutable();

CREATE OR REPLACE FUNCTION cashier_shift_retained() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'cashier shifts are permanent' USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER cashier_shift_retained
BEFORE DELETE ON "cashier_shifts"
FOR EACH ROW EXECUTE FUNCTION cashier_shift_retained();
