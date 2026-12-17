-- RestroFlow phase 6: table booking from the restaurant website (additive, default off).
ALTER TABLE "branches" ADD COLUMN "websiteBookingEnabled" BOOLEAN NOT NULL DEFAULT false;
