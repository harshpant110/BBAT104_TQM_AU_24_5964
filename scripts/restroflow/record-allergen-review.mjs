// Generates an idempotent, append-only SQL transaction that records honest
// initial allergen declarations (`allergen_subjects`, `allergen_revisions`,
// `allergen_sources`, `audit_logs`) for all active menu items, ingredients,
// and modifiers based strictly on actual recipe ingredients and existing
// legacy positive warnings.
//
// Safety invariants:
// - NEVER marks any allergen DECLARED_ABSENT without real supplier/human proof.
// - NEVER inserts `allergen_reviews` (`coverageConfirmed = true`) automatically.
// - NEVER modifies `menu_items`, `recipe_ingredients`, `ingredients`, or inventory.
// - Skips any subject that already has a declaration revision (idempotent).
// - Preserves all existing legacy positive warnings and explicitly flags
//   mismatches, compound/ambiguous ingredients, and unverified cross-contact.

import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function allergenFingerprint(value) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

function psqlJson(sql) {
  const out = execFileSync(
    'docker',
    [
      'compose', 'exec', '-T', 'postgres',
      'psql', '-U', 'nodedr', '-d', 'nodedr_restaurant',
      '-t', '-A', '-c', sql,
    ],
    { encoding: 'utf8' },
  ).trim();
  return out ? JSON.parse(out) : [];
}

function sqlStr(value) {
  if (value === null || value === undefined) return 'NULL';
  return `'${String(value).replaceAll("'", "''")}'`;
}

// Explicit, conservative ingredient evidence map against the 14-allergen catalog.
// Only direct, unambiguous ingredient identities map to PRESENT.
// Ambiguous/compound ingredients are explicitly flagged for verification.
const INGREDIENT_EVIDENCE = {
  'Butter': { present: ['milk'], status: 'CONTAINS_DECLARED', note: 'Dairy product (butter).' },
  'Fresh cream': { present: ['milk'], status: 'CONTAINS_DECLARED', note: 'Dairy product (cream).' },
  'Ghee': { present: ['milk'], status: 'CONTAINS_DECLARED', note: 'Clarified butter (milk fat).' },
  'Khoya': { present: ['milk'], status: 'CONTAINS_DECLARED', note: 'Reduced milk solids.' },
  'Milk': { present: ['milk'], status: 'CONTAINS_DECLARED', note: 'Dairy milk.' },
  'Paneer': { present: ['milk'], status: 'CONTAINS_DECLARED', note: 'Fresh milk cheese.' },
  'Vanilla ice cream': {
    present: ['milk'],
    status: 'CONTAINS_DECLARED_NEEDS_VERIFICATION',
    note: 'Dairy base confirmed; compound product — supplier specification required for eggs, soy, tree nuts, or gluten.',
    ambiguous: true,
  },
  'Yogurt': { present: ['milk'], status: 'CONTAINS_DECLARED', note: 'Fermented dairy product.' },
  'Refined flour (maida)': { present: ['gluten'], status: 'CONTAINS_DECLARED', note: 'Refined wheat flour (gluten).' },
  'Wheat flour (atta)': { present: ['gluten'], status: 'CONTAINS_DECLARED', note: 'Whole wheat flour (gluten).' },
  'Cashew': { present: ['tree_nuts'], status: 'CONTAINS_DECLARED', note: 'Tree nut (cashew).' },
  'Fish fillet (basa)': { present: ['fish'], status: 'CONTAINS_DECLARED', note: 'Fish species (basa).' },

  // Compound / ambiguous ingredients — NEVER treat as allergen-free.
  'Cooking oil': {
    present: [],
    status: 'NEEDS_VERIFICATION',
    note: 'Ambiguous oil source (could be soybean, peanut, mustard, etc.). Supplier specification required.',
    ambiguous: true,
  },
  'Garam masala': {
    present: [],
    status: 'NEEDS_VERIFICATION',
    note: 'Compound spice blend; full composition and possible mustard, celery, sesame, tree-nut, or gluten cross-contact unverified.',
    ambiguous: true,
  },
  'Ginger-garlic paste': {
    present: [],
    status: 'NEEDS_VERIFICATION',
    note: 'Prepared compound paste; preservatives, sulphites, or added oil unverified without supplier label.',
    ambiguous: true,
  },
  'Mango pulp': {
    present: [],
    status: 'NEEDS_VERIFICATION',
    note: 'Processed fruit pulp; sulphites or additives unverified without supplier specification.',
    ambiguous: true,
  },
  'Mixed vegetables': {
    present: [],
    status: 'NEEDS_VERIFICATION',
    note: 'Unspecified vegetable mix; presence of celery or other allergens unverified.',
    ambiguous: true,
  },
  'Soda (300 ml)': {
    present: [],
    status: 'NEEDS_VERIFICATION',
    note: 'Brand and label unspecified; additives or sulphites unverified.',
    ambiguous: true,
  },
};

const LEGACY_TO_CODE = {
  'milk': 'milk',
  'dairy': 'milk',
  'gluten': 'gluten',
  'wheat': 'gluten',
  'egg': 'eggs',
  'eggs': 'eggs',
  'peanut': 'peanuts',
  'peanuts': 'peanuts',
  'tree nut': 'tree_nuts',
  'tree nuts': 'tree_nuts',
  'soy': 'soy',
  'soya': 'soy',
  'soybeans': 'soy',
  'fish': 'fish',
  'crustaceans': 'crustaceans',
  'shellfish': 'crustaceans',
  'sesame': 'sesame',
  'mustard': 'mustard',
  'celery': 'celery',
  'sulphites': 'sulphites',
  'sulfites': 'sulphites',
  'lupin': 'lupin',
  'molluscs': 'molluscs',
};

const MODIFIER_EVIDENCE = {
  'Extra butter': {
    present: ['milk'],
    note: 'Name indicates dairy butter; no linked ingredient record or supplier specification yet.',
    ambiguous: true,
  },
  'Extra gravy': {
    present: [],
    note: 'Compound gravy with no linked recipe or ingredient breakdown (may contain dairy, tree nuts, or spices).',
    ambiguous: true,
  },
  'Hot': {
    present: [],
    note: 'No linked ingredient record; spice blend composition unverified.',
    ambiguous: true,
  },
  'Medium': {
    present: [],
    note: 'No linked ingredient record; spice blend composition unverified.',
    ambiguous: true,
  },
  'Mild': {
    present: [],
    note: 'No linked ingredient record; spice blend composition unverified.',
    ambiguous: true,
  },
};

const config = psqlJson(`
  SELECT json_build_object(
    'branchId', "branchId",
    'version', version,
    'enabled', enabled,
    'catalog', catalog
  )
  FROM allergen_configs
  LIMIT 1;
`);
if (!config?.enabled) {
  throw new Error('Allergen configuration must be enabled before running this review.');
}

const actor = psqlJson(`
  SELECT json_build_object('id', u.id, 'name', u.name)
  FROM users u JOIN roles r ON r.id = u."roleId"
  WHERE r.name = 'OWNER' AND u."isActive" = true
  ORDER BY u."createdAt" ASC
  LIMIT 1;
`);

const branchId = config.branchId;
const catalog = config.catalog;
const catalogVersion = config.version;
const codes = catalog.map((a) => a.code);
const today = '2026-12-21';

const ingredients = psqlJson(`
  SELECT coalesce(json_agg(row_to_json(t)), '[]'::json)
  FROM (
    SELECT i.id, i.name, i.unit, i.category
    FROM ingredients i
    WHERE i."branchId" = ${sqlStr(branchId)} AND i."isActive" = true
    ORDER BY i.name
  ) t;
`);

const menuItems = psqlJson(`
  SELECT coalesce(json_agg(row_to_json(t)), '[]'::json)
  FROM (
    SELECT
      mi.id,
      mi.name,
      mc.name AS category,
      mi.allergens AS legacy,
      coalesce(
        (SELECT json_agg(json_build_object('ingredientId', i.id, 'name', i.name, 'quantity', ri.quantity, 'unit', i.unit) ORDER BY i.name)
         FROM recipe_ingredients ri
         JOIN ingredients i ON i.id = ri."ingredientId"
         WHERE ri."menuItemId" = mi.id),
        '[]'::json
      ) AS lines
    FROM menu_items mi
    LEFT JOIN menu_categories mc ON mc.id = mi."categoryId"
    WHERE mi."branchId" = ${sqlStr(branchId)} AND mi."isActive" = true
    ORDER BY mi.name
  ) t;
`);

const modifiers = psqlJson(`
  SELECT coalesce(json_agg(row_to_json(t)), '[]'::json)
  FROM (
    SELECT m.id, m.name, mg.name AS group_name
    FROM modifiers m
    JOIN modifier_groups mg ON mg.id = m."groupId"
    WHERE mg."branchId" = ${sqlStr(branchId)} AND m."isActive" = true
    ORDER BY mg.name, m.name
  ) t;
`);

const existingSubjects = new Set(
  psqlJson(`
    SELECT coalesce(json_agg(key), '[]'::json)
    FROM (
      SELECT
        CASE
          WHEN s."ingredientId" IS NOT NULL THEN 'ingredient:' || s."ingredientId"
          WHEN s."menuItemId" IS NOT NULL THEN 'menu:' || s."menuItemId"
          ELSE 'modifier:' || s."modifierId"
        END AS key
      FROM allergen_subjects s
      JOIN allergen_revisions r ON r."subjectId" = s.id
      WHERE s."branchId" = ${sqlStr(branchId)}
    ) t;
  `),
);

function buildResults(presentCodes) {
  const present = new Set(presentCodes);
  return Object.fromEntries(
    codes.map((code) => [code, present.has(code) ? 'PRESENT' : 'UNKNOWN']),
  );
}

const statements = ['BEGIN;'];
const report = {
  ingredients: { total: ingredients.length, contains: [], ambiguous: [], noneDeclared: [] },
  modifiers: { total: modifiers.length, contains: [], ambiguous: [] },
  menu: { total: menuItems.length, contains: [], ambiguous: [], noneDeclared: [], mismatches: [] },
  skippedExisting: 0,
};

function emitDeclaration({ kind, entityId, name, presentCodes, sourceScope, reference }) {
  const key = `${kind}:${entityId}`;
  if (existingSubjects.has(key)) {
    report.skippedExisting += 1;
    return;
  }
  const subjectId = allergenFingerprint({ branchId, key });
  const revisionId = randomUUID();
  const sourceId = randomUUID();
  const results = buildResults(presentCodes);
  const col =
    kind === 'ingredient' ? '"ingredientId"' : kind === 'menu' ? '"menuItemId"' : '"modifierId"';

  statements.push(`
INSERT INTO allergen_subjects (id, "branchId", ${col})
VALUES (${sqlStr(subjectId)}, ${sqlStr(branchId)}, ${sqlStr(entityId)})
ON CONFLICT (id) DO NOTHING;

INSERT INTO allergen_revisions (
  id, "subjectId", "parentIds", "sourceIds", "catalogVersion", catalog, "sourceScope", "createdById", "createdByName"
)
VALUES (
  ${sqlStr(revisionId)},
  ${sqlStr(subjectId)},
  ARRAY[]::text[],
  ARRAY[${sqlStr(sourceId)}]::text[],
  ${sqlStr(catalogVersion)},
  ${sqlStr(JSON.stringify(catalog))}::jsonb,
  ${sqlStr(sourceScope)},
  ${sqlStr(actor.id)},
  ${sqlStr(`${actor.name} (Automated recipe review)`)}
);

INSERT INTO allergen_sources (
  id, "revisionId", "supplierId", reference, "evidenceDate", "validUntil", results
)
VALUES (
  ${sqlStr(sourceId)},
  ${sqlStr(revisionId)},
  NULL,
  ${sqlStr(reference)},
  ${sqlStr(today)},
  NULL,
  ${sqlStr(JSON.stringify(results))}::jsonb
);

INSERT INTO audit_logs (id, "userId", action, entity, "entityId", metadata)
VALUES (
  ${sqlStr(randomUUID())},
  ${sqlStr(actor.id)},
  'allergens.revision',
  'AllergenRevision',
  ${sqlStr(revisionId)},
  ${sqlStr(JSON.stringify({ branchId, subject: key, automatedRecipeReview: true, crossContaminationVerified: false }))}::jsonb
);`);
}

// 1. Ingredients
for (const ing of ingredients) {
  const ev = INGREDIENT_EVIDENCE[ing.name];
  const presentCodes = ev?.present ?? [];
  const note =
    ev?.note ??
    'Single raw/basic ingredient; no configured allergen identified from ingredient name. Supplier declaration and cross-contamination remain unverified.';
  const statusTag = presentCodes.length
    ? ev?.ambiguous
      ? 'Contains declared allergen(s) + needs verification'
      : 'Contains declared allergen(s)'
    : ev?.ambiguous
      ? 'Needs verification (ambiguous/compound ingredient)'
      : 'No declared allergens identified (unverified)';
  emitDeclaration({
    kind: 'ingredient',
    entityId: ing.id,
    name: ing.name,
    presentCodes,
    sourceScope: `${statusTag}. ${note} All unflagged allergens remain UNKNOWN (not certified absent); cross-contamination not verified.`,
    reference: `Initial ingredient review (${ing.name}, ${ing.category ?? 'Uncategorized'}) — supplier spec & cross-contamination pending`,
  });
  if (presentCodes.length) report.ingredients.contains.push({ name: ing.name, allergens: presentCodes, ambiguous: !!ev?.ambiguous });
  else if (ev?.ambiguous) report.ingredients.ambiguous.push({ name: ing.name, note });
  else report.ingredients.noneDeclared.push(ing.name);
}

// 2. Modifiers
for (const mod of modifiers) {
  const ev = MODIFIER_EVIDENCE[mod.name] ?? { present: [], note: 'No linked ingredient record.', ambiguous: true };
  emitDeclaration({
    kind: 'modifier',
    entityId: mod.id,
    name: mod.name,
    presentCodes: ev.present,
    sourceScope: `Needs verification. Modifier "${mod.name}" (${mod.group_name}) has no linked recipe ingredients. ${ev.note} Cross-contamination not verified.`,
    reference: `Initial modifier review (${mod.group_name} / ${mod.name}) — link ingredients & confirm supplier spec`,
  });
  if (ev.present.length) report.modifiers.contains.push({ name: mod.name, allergens: ev.present });
  report.modifiers.ambiguous.push({ name: mod.name, note: ev.note });
}

// 3. Menu items
for (const item of menuItems) {
  const recipeSet = new Set();
  const ambiguousNames = [];
  for (const line of item.lines) {
    const ev = INGREDIENT_EVIDENCE[line.name];
    for (const code of ev?.present ?? []) recipeSet.add(code);
    if (ev?.ambiguous) ambiguousNames.push(line.name);
  }
  const legacySet = new Set(
    (item.legacy ?? [])
      .map((label) => LEGACY_TO_CODE[String(label).trim().toLowerCase()])
      .filter(Boolean),
  );
  const combined = [...new Set([...recipeSet, ...legacySet])].sort();
  const recipeOnly = [...recipeSet].sort();
  const legacyOnly = [...legacySet].filter((c) => !recipeSet.has(c)).sort();
  const missedInLegacy = recipeOnly.filter((c) => !legacySet.has(c));

  const notes = [];
  if (item.lines.length === 0) {
    notes.push('Missing recipe — cannot verify ingredients.');
  } else {
    notes.push(`Linked recipe (${item.lines.length} ingredient(s)): ${item.lines.map((l) => `${l.name} (${Number(l.quantity)} ${l.unit})`).join(', ')}.`);
  }
  if (ambiguousNames.length) {
    notes.push(`Ambiguous/compound ingredient(s) requiring supplier verification: ${ambiguousNames.join(', ')}.`);
  }
  if (legacyOnly.length) {
    notes.push(`Existing legacy tag(s) preserved pending recipe confirmation (not present in current DB recipe): ${legacyOnly.join(', ')}.`);
    report.menu.mismatches.push({ name: item.name, type: 'LEGACY_NOT_IN_RECIPE', codes: legacyOnly });
  }
  if (missedInLegacy.length) {
    notes.push(`Recipe ingredient allergen(s) missing from prior legacy tag: ${missedInLegacy.join(', ')}.`);
    report.menu.mismatches.push({ name: item.name, type: 'RECIPE_MISSING_FROM_LEGACY', codes: missedInLegacy });
  }
  notes.push('Cross-contamination and shared-equipment handling not verified; unflagged allergens remain UNKNOWN.');

  emitDeclaration({
    kind: 'menu',
    entityId: item.id,
    name: item.name,
    presentCodes: combined,
    sourceScope: notes.join(' '),
    reference: `Initial recipe-based allergen declaration (${item.category ?? 'Uncategorized'}) — human review & cross-contamination check required`,
  });

  if (combined.length) {
    report.menu.contains.push({
      name: item.name,
      allergens: combined,
      ambiguous: ambiguousNames,
      legacyOnly,
      missedInLegacy,
    });
  } else if (item.lines.length === 0 || ambiguousNames.length) {
    report.menu.ambiguous.push({ name: item.name, ambiguous: ambiguousNames, missingRecipe: item.lines.length === 0 });
  } else {
    report.menu.noneDeclared.push(item.name);
  }
}

statements.push('COMMIT;');

if (process.argv.includes('--apply')) {
  execFileSync(
    'docker',
    ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'nodedr', '-d', 'nodedr_restaurant', '-v', 'ON_ERROR_STOP=1'],
    { input: statements.join('\n'), encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] },
  );
  console.log('APPLIED');
} else {
  console.log('DRY RUN');
}
console.log(JSON.stringify(report, null, 2));
