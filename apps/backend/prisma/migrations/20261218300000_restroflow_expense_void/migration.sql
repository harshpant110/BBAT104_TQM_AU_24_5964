-- RestroFlow phase 9 (ALL-010): expenses are voided with a reason instead of deleted. Additive.
ALTER TYPE "ExpenseStatus" ADD VALUE 'VOIDED';

ALTER TABLE "expenses" ADD COLUMN "voidReason" TEXT,
ADD COLUMN "voidedAt" TIMESTAMP(3),
ADD COLUMN "voidedById" TEXT;
