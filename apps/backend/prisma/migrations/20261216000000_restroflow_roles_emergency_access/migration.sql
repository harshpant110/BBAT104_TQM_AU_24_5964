-- RestroFlow phase 2: additive only. No existing row or column is changed or removed.

-- Retired system roles stay in place; they are only hidden from new assignments.
ALTER TABLE "roles" ADD COLUMN "retiredAt" TIMESTAMP(3);

-- Which RestroFlow role preset has been applied to this restaurant (0 = none yet).
ALTER TABLE "restaurants" ADD COLUMN "rolePresetVersion" INTEGER NOT NULL DEFAULT 0;

-- Owner emergency access history.
CREATE TABLE "emergency_access_grants" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "permissions" TEXT[],
    "reason" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "endedReason" TEXT,
    "endNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "emergency_access_grants_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "emergency_access_grants_userId_endedAt_idx" ON "emergency_access_grants"("userId", "endedAt");
CREATE INDEX "emergency_access_grants_restaurantId_createdAt_idx" ON "emergency_access_grants"("restaurantId", "createdAt");
CREATE INDEX "emergency_access_grants_endedAt_expiresAt_idx" ON "emergency_access_grants"("endedAt", "expiresAt");

ALTER TABLE "emergency_access_grants" ADD CONSTRAINT "emergency_access_grants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
