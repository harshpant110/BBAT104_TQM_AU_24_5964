-- RestroFlow: refunds of money received on a part-paid (still open) bill.
-- Existing refunds were all made on settled bills, so they keep false.
ALTER TABLE "refunds" ADD COLUMN "beforeSettlement" BOOLEAN NOT NULL DEFAULT false;
