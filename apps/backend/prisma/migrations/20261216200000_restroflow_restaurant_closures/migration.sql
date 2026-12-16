-- RestroFlow phase 3: temporary closures over whole days (additive only).
-- CreateTable
CREATE TABLE "restaurant_closures" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "restaurant_closures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "restaurant_closures_restaurantId_endsOn_idx" ON "restaurant_closures"("restaurantId", "endsOn");

-- AddForeignKey
ALTER TABLE "restaurant_closures" ADD CONSTRAINT "restaurant_closures_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
