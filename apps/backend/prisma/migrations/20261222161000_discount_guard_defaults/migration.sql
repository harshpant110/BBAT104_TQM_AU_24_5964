-- Discounts are limited and need a reason by default (changeable in Settings > Finance).
-- AlterTable
ALTER TABLE "restaurants" ALTER COLUMN "maxManualDiscountPercent" SET DEFAULT 20,
ALTER COLUMN "requireDiscountReason" SET DEFAULT true;

-- Restaurants still on the old, unguarded defaults get the new ones.
UPDATE "restaurants"
SET "maxManualDiscountPercent" = 20, "requireDiscountReason" = true
WHERE "maxManualDiscountPercent" = 100 AND "requireDiscountReason" = false;
