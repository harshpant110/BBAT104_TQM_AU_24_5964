-- RestroFlow phase 6: guest takeaway from the restaurant website (additive, default off).
ALTER TABLE "branches" ADD COLUMN "websiteTakeawayEnabled" BOOLEAN NOT NULL DEFAULT false;
