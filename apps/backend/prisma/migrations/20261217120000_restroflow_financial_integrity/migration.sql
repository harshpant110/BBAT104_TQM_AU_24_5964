-- RestroFlow phase 4: financial integrity. Additive only: new nullable or
-- defaulted columns; no existing row or column changes meaning.

-- Approval limits (Owner settings).
ALTER TABLE "restaurants" ADD COLUMN "refundApprovalLimit" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "restaurants" ADD COLUMN "cancelApprovalLimit" DECIMAL(12,2);

-- Void instead of delete.
ALTER TABLE "orders" ADD COLUMN "voidedAt" TIMESTAMP(3);
ALTER TABLE "orders" ADD COLUMN "voidReason" TEXT;
ALTER TABLE "orders" ADD COLUMN "voidedById" TEXT;
CREATE INDEX "orders_branchId_voidedAt_idx" ON "orders" ("branchId", "voidedAt");

-- Who approved a refund above the limit.
ALTER TABLE "refunds" ADD COLUMN "approvedById" TEXT;
