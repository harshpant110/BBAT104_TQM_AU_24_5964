-- RestroFlow: one restaurant, one designated primary branch (additive, backward compatible).

-- 1. Primary branch: explicit flag, backfilled with each restaurant's oldest branch.
ALTER TABLE "branches" ADD COLUMN "isPrimary" BOOLEAN NOT NULL DEFAULT false;

UPDATE "branches" b SET "isPrimary" = true
FROM (
  SELECT DISTINCT ON ("restaurantId") id
  FROM "branches"
  ORDER BY "restaurantId", "createdAt" ASC, id ASC
) first_branch
WHERE b.id = first_branch.id;

CREATE UNIQUE INDEX "branches_one_primary_per_restaurant"
  ON "branches" ("restaurantId") WHERE "isPrimary";

-- 2. Database-level single-restaurant rule. Existing rows are never touched
--    (an upgraded install that already holds several keeps them), but no new
--    restaurant or branch can be added once one exists. Only a database whose
--    owner sets restroflow.allow_multiple_restaurants = 'on' (the automated
--    test databases, via ALTER DATABASE ... SET) may hold more.
CREATE OR REPLACE FUNCTION restroflow_enforce_single_restaurant() RETURNS trigger AS $$
BEGIN
  IF coalesce(current_setting('restroflow.allow_multiple_restaurants', true), 'off') = 'on' THEN
    RETURN NEW;
  END IF;
  -- Serialise concurrent inserts so two cannot both see an empty table.
  PERFORM pg_advisory_xact_lock(hashtext('restroflow_single_restaurant'));
  IF TG_TABLE_NAME = 'restaurants' THEN
    IF EXISTS (SELECT 1 FROM "restaurants") THEN
      RAISE EXCEPTION 'RestroFlow runs one restaurant; a second restaurant cannot be created'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'branches' THEN
    IF EXISTS (SELECT 1 FROM "branches") THEN
      RAISE EXCEPTION 'RestroFlow runs one restaurant location; another branch cannot be created'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "restaurants_single_restaurant"
  BEFORE INSERT ON "restaurants"
  FOR EACH ROW EXECUTE FUNCTION restroflow_enforce_single_restaurant();

CREATE TRIGGER "branches_single_branch"
  BEFORE INSERT ON "branches"
  FOR EACH ROW EXECUTE FUNCTION restroflow_enforce_single_restaurant();
