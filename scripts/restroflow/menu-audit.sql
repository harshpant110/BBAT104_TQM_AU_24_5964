-- Read-only audit of menu categories and dishes. The transaction is READ ONLY, so it cannot change anything.
--   docker compose exec -T postgres psql -U nodedr -d nodedr_restaurant < scripts/restroflow/menu-audit.sql
BEGIN TRANSACTION READ ONLY;

\echo '1. Categories in saved order (a dish is always in one category: menu_items."categoryId" cannot be null)'
SELECT c."branchId", c."sortOrder", c.name, c.id, c."isActive", c."showOnWebsite",
       count(i.id) AS dishes, count(i.id) FILTER (WHERE i."isActive") AS on_sale
FROM menu_categories c LEFT JOIN menu_items i ON i."categoryId" = c.id
GROUP BY c.id ORDER BY 1, 2, c.id;

\echo '2. Totals'
SELECT (SELECT count(*) FROM menu_categories) AS categories,
       (SELECT count(*) FROM menu_items) AS dishes,
       (SELECT count(*) FROM menu_items i LEFT JOIN menu_categories c ON c.id = i."categoryId" WHERE c.id IS NULL) AS without_category,
       (SELECT count(*) FROM menu_items i JOIN menu_categories c ON c.id = i."categoryId" WHERE c."branchId" <> i."branchId") AS in_another_branchs_category,
       (SELECT count(*) FROM menu_categories c WHERE NOT EXISTS (SELECT 1 FROM menu_items i WHERE i."categoryId" = c.id)) AS empty_categories;

\echo '3. Positions used twice in a branch (fixed by migration 20261222180000)'
SELECT "branchId", "sortOrder", string_agg(name, ' | ' ORDER BY id) AS categories
FROM menu_categories GROUP BY 1, 2 HAVING count(*) > 1 ORDER BY 1, 2;

\echo '4. Category names that differ only in case, spaces or punctuation'
SELECT "branchId", string_agg(name, ' | ' ORDER BY id) AS categories
FROM menu_categories
GROUP BY "branchId", regexp_replace(lower(name), '[^[:alnum:]]', '', 'g') HAVING count(*) > 1;

\echo '5. Dishes whose veg mark contradicts the category name'
SELECT c.name AS category, i.name AS dish, i."isVeg", i.id
FROM menu_items i JOIN menu_categories c ON c.id = i."categoryId"
WHERE (c.name ~* '\mveg' AND c.name !~* '\mnon[- ]?veg' AND NOT i."isVeg") OR (c.name ~* '\mnon[- ]?veg' AND i."isVeg")
ORDER BY 1, 2;

\echo '6. Every dish, to read through'
SELECT c.name AS category, i.name AS dish, i."isVeg", i."isActive", i.id, i.description,
       (SELECT string_agg(g.name, ', ' ORDER BY g.name)
        FROM recipe_ingredients r JOIN ingredients g ON g.id = r."ingredientId" WHERE r."menuItemId" = i.id) AS recipe
FROM menu_items i LEFT JOIN menu_categories c ON c.id = i."categoryId"
ORDER BY i."branchId", c."sortOrder", c.id, i."sortOrder", i.id;

\echo '7. Migrations applied, newest last'
SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY started_at DESC LIMIT 8;

ROLLBACK;
