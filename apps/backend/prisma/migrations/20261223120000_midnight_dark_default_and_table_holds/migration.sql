-- Midnight Dark is the default theme. People who chose a theme themselves keep it; only rows still on the old
-- default without a recorded choice move.
ALTER TABLE "users" ALTER COLUMN "themePreference" SET DEFAULT 'midnight-dark';
UPDATE "users" u
SET "themePreference" = 'midnight-dark'
WHERE u."themePreference" = 'default-light'
  AND NOT EXISTS (
    SELECT 1 FROM "audit_logs" a
    WHERE a."action" = 'user.theme_updated' AND a."entityId" = u."id"
  );

-- A booking used to mark its table RESERVED on the floor the moment it was made, even for another day. The app now
-- shows it from an hour before the booking until it is over, so tables held only by a booking for later go back to
-- AVAILABLE. No booking is changed, and a table held by hand, with no booking waiting, stays as it is.
UPDATE "tables" t
SET "status" = 'AVAILABLE', "statusSince" = (now() AT TIME ZONE 'UTC')
WHERE t."status" = 'RESERVED'
  AND EXISTS (SELECT 1 FROM "reservations" r WHERE r."tableId" = t."id" AND r."status" IN ('RESERVED', 'CONFIRMED'))
  AND NOT EXISTS (
    SELECT 1 FROM "reservations" r
    WHERE r."tableId" = t."id"
      AND r."status" IN ('RESERVED', 'CONFIRMED')
      AND r."reservedAt" <= (now() AT TIME ZONE 'UTC') + interval '60 minutes'
      AND r."reservedAt" + r."durationMinutes" * interval '1 minute' > (now() AT TIME ZONE 'UTC')
  );
