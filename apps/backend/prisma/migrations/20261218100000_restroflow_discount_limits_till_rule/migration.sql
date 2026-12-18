-- RestroFlow phase 9: per-person discount limits, item discounts, cash only inside an open till shift. Additive only.
ALTER TABLE "order_items" ADD COLUMN     "discountAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "restaurants" ADD COLUMN     "requireTillShiftForCash" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "users" ADD COLUMN     "discountLimitAmount" DECIMAL(12,2),
ADD COLUMN     "discountLimitPercent" DECIMAL(5,2);
