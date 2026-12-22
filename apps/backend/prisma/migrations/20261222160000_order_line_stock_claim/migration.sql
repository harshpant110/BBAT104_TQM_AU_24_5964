-- Stock is now deducted once per order line instead of once per bill.
-- AlterTable
ALTER TABLE "order_items" ADD COLUMN "stockOrderId" TEXT;

-- Finished bills already moved their stock (or never will).
UPDATE "order_items" oi
SET "stockOrderId" = oi."orderId"
FROM "orders" o
WHERE o."id" = oi."orderId" AND o."status" IN ('PAID', 'CANCELLED');

-- Unpaid bills with served food: the old rule deducted every line that was on
-- the bill at the first consumption movement, so later rounds stay unclaimed.
UPDATE "order_items" oi
SET "stockOrderId" = k."orderId"
FROM "kot_items" ki
JOIN "kots" k ON k."id" = ki."kotId"
JOIN (
  SELECT "orderId", MIN("createdAt") AS "at"
  FROM "stock_movements"
  WHERE "type" = 'CONSUMPTION' AND "orderId" IS NOT NULL
  GROUP BY "orderId"
) m ON m."orderId" = k."orderId" AND k."createdAt" <= m."at"
WHERE ki."orderItemId" = oi."id" AND oi."stockOrderId" IS NULL;
