-- RestroFlow Phase 5: waiter-to-cashier bill handoff. Additive only.
ALTER TABLE "orders" ADD COLUMN     "billRequestedAt" TIMESTAMP(3),
ADD COLUMN     "billRequestedById" TEXT,
ADD COLUMN     "billTakenAt" TIMESTAMP(3),
ADD COLUMN     "billTakenById" TEXT;

CREATE INDEX "orders_branchId_billRequestedAt_idx" ON "orders"("branchId", "billRequestedAt");

ALTER TABLE "orders" ADD CONSTRAINT "orders_billRequestedById_fkey" FOREIGN KEY ("billRequestedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "orders" ADD CONSTRAINT "orders_billTakenById_fkey" FOREIGN KEY ("billTakenById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
