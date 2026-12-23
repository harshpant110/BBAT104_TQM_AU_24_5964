-- Website customer accounts, and which online method (UPI or card) a payment link was limited to.
-- Additive only: two new tables, one new enum and two nullable columns. No existing row changes.
-- Undo: DROP the two columns, the two tables and the enum.

-- CreateEnum
CREATE TYPE "OnlinePaymentMethod" AS ENUM ('UPI', 'CARD');

-- AlterTable
ALTER TABLE "gateway_payments" ADD COLUMN     "method" "OnlinePaymentMethod";

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "customerAccountId" TEXT;

-- CreateTable
CREATE TABLE "customer_accounts" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "phoneKey" TEXT,
    "passwordHash" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "termsAcceptedAt" TIMESTAMP(3) NOT NULL,
    "lastLoginAt" TIMESTAMP(3),
    "resetTokenHash" TEXT,
    "resetExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_accounts_pkey" PRIMARY KEY ("id"),
    -- An account needs something to sign in with.
    CONSTRAINT "customer_accounts_identifier_check" CHECK ("email" IS NOT NULL OR "phoneKey" IS NOT NULL)
);

-- CreateTable
CREATE TABLE "customer_sessions" (
    "tokenHash" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_sessions_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateIndex
CREATE INDEX "customer_sessions_accountId_idx" ON "customer_sessions"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_accounts_customerId_key" ON "customer_accounts"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_accounts_resetTokenHash_key" ON "customer_accounts"("resetTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "customer_accounts_restaurantId_email_key" ON "customer_accounts"("restaurantId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "customer_accounts_restaurantId_phoneKey_key" ON "customer_accounts"("restaurantId", "phoneKey");

-- CreateIndex
CREATE INDEX "orders_customerAccountId_createdAt_idx" ON "orders"("customerAccountId", "createdAt");

-- AddForeignKey
ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_customerAccountId_fkey" FOREIGN KEY ("customerAccountId") REFERENCES "customer_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_sessions" ADD CONSTRAINT "customer_sessions_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "customer_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
