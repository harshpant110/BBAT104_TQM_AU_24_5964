-- RestroFlow: an empty cancellation limit used to mean "no approval ever".
-- It now means the same as 0: every cancellation of a bill with items needs
-- someone holding orders.cancel.approve. Existing empty limits become 0, so
-- no restaurant silently keeps a bypass; an Owner who wants small
-- cancellations without approval sets a positive limit in Settings.
UPDATE "restaurants" SET "cancelApprovalLimit" = 0 WHERE "cancelApprovalLimit" IS NULL;
ALTER TABLE "restaurants" ALTER COLUMN "cancelApprovalLimit" SET DEFAULT 0;
ALTER TABLE "restaurants" ALTER COLUMN "cancelApprovalLimit" SET NOT NULL;
