-- RestroFlow phase 6: optional waiter confirmation of new table-QR orders (additive, default off).
ALTER TABLE "branches" ADD COLUMN "confirmQrOrders" BOOLEAN NOT NULL DEFAULT false;
