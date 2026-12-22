-- Menu categories already have "sortOrder", but every category added in the app was saved as 0, so several could
-- share a position and come back in any order. Give each branch the positions 0, 1, 2, ... in the order it has now;
-- categories that shared a position keep the order they were created in (ids start with a timestamp).
-- Only "sortOrder" changes: ids, names, settings and dishes are untouched.
UPDATE "menu_categories" AS c
SET "sortOrder" = ranked.position
FROM (
  SELECT "id", (ROW_NUMBER() OVER (PARTITION BY "branchId" ORDER BY "sortOrder", "id") - 1)::int AS position
  FROM "menu_categories"
) AS ranked
WHERE ranked."id" = c."id" AND c."sortOrder" <> ranked.position;
