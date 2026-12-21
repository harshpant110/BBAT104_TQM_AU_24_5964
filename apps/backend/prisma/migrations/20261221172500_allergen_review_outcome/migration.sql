-- AlterTable
ALTER TABLE "allergen_reviews"
ADD COLUMN "outcome" TEXT NOT NULL DEFAULT 'REVIEWED_VERIFICATION_REQUIRED';

-- Preserve only valid review outcome values; existing append-only triggers remain unchanged.
ALTER TABLE "allergen_reviews"
ADD CONSTRAINT "allergen_review_outcome_check"
CHECK ("outcome" IN ('REVIEWED', 'REVIEWED_VERIFICATION_REQUIRED'));
