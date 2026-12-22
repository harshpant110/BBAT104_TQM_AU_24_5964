import { z } from "zod";

export const allergenStateSchema = z.enum([
  "PRESENT",
  "MAY_CONTAIN",
  "DECLARED_ABSENT",
  "UNKNOWN",
]);
export type AllergenState = z.infer<typeof allergenStateSchema>;
const code = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_-]{0,63}$/);
const id = z.string().min(1).max(200);
const instant = z.string().datetime({ offset: true });

export const allergenSettingsSchema = z
  .object({
    enabled: z.boolean(),
    expectedVersion: z.string().nullable(),
    reference: z.string().trim().max(2000),
    catalog: z
      .array(z.object({ code, name: z.string().trim().min(1).max(120) }))
      .max(100),
  })
  .superRefine((v, ctx) => {
    if (v.enabled && !v.catalog.length)
      ctx.addIssue({
        code: "custom",
        path: ["catalog"],
        message: "Select at least one allergen before enabling declarations",
      });
    if (new Set(v.catalog.map((a) => a.code)).size !== v.catalog.length)
      ctx.addIssue({
        code: "custom",
        path: ["catalog"],
        message: "Allergen codes must be unique",
      });
  });
export type AllergenSettingsDto = z.infer<typeof allergenSettingsSchema>;

export const allergenSourceSchema = z.object({
  supplierId: id.nullable().default(null),
  reference: z.string().trim().min(1).max(2000),
  evidenceDate: z.string().date(),
  validUntil: instant.nullable().optional(),
  results: z.record(code, allergenStateSchema),
});
export type AllergenSourceDto = z.infer<typeof allergenSourceSchema>;
export const allergenRevisionSchema = z.object({
  expectedHeads: z.array(id).max(100),
  sourceScope: z.string().trim().min(1).max(2000),
  sources: z.array(allergenSourceSchema).min(1).max(100),
});
export type AllergenRevisionDto = z.infer<typeof allergenRevisionSchema>;
export const allergenReviewSchema = z.object({
  expectedReviewHeads: z.array(id).max(100),
  revisionId: id,
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  coverageConfirmed: z.literal(true),
  nextReviewAt: instant.nullable().default(null),
});
export type AllergenReviewDto = z.infer<typeof allergenReviewSchema>;
export const allergenReviewOutcomeSchema = z.enum([
  "REVIEWED",
  "REVIEWED_VERIFICATION_REQUIRED",
]);
export type AllergenReviewOutcome = z.infer<typeof allergenReviewOutcomeSchema>;
export const allergenReviewStatusSchema = z.enum([
  "PENDING_REVIEW",
  "REVIEWED",
  "REVIEWED_VERIFICATION_REQUIRED",
]);
export type AllergenReviewStatus = z.infer<typeof allergenReviewStatusSchema>;
export const allergenSubjectKindSchema = z.enum([
  "ingredient",
  "menu",
  "modifier",
]);
export type AllergenSubjectKind = z.infer<typeof allergenSubjectKindSchema>;

/** Only these fields may leave the staff evidence workspace. */
export interface AllergenSummary {
  enabled: boolean;
  complete: boolean;
  /** Every declaration in the composition has a current staff review; unlisted allergens may still be unknown. */
  reviewed?: boolean;
  /** DEMO ONLY: complete through synthetic-data coverage confirmation; unknown rows mean "not declared". */
  demoCoverage?: boolean;
  results: { code: string; name: string; state: AllergenState }[];
  legacyWarnings: string[];
  capturedAt: string;
  /** Earliest source/review deadline in the composition. */
  validUntil?: string | null;
  includesAlternatives: boolean;
  offline?: boolean;
}

/** Legacy tags match a catalog code or name, ignoring case and a plural "s" ("Egg" = "Eggs"). */
export function sameAllergen(value: string, a: { code: string | null; name: string }): boolean {
  const norm = (v: string) => v.trim().toLowerCase().replace(/s$/, "");
  return norm(value) === norm(a.code ?? "") || norm(value) === norm(a.name);
}

/** What a guest page may say about a dish. Only DECLARED is ever shown; the other two stay apart so that missing
 * information is never mistaken for "free of allergens". */
export interface GuestAllergens {
  status: "DECLARED" | "NONE_DECLARED" | "UNKNOWN";
  contains: { code: string | null; name: string }[];
  mayContain: { code: string | null; name: string }[];
}

export function guestAllergens(
  information: AllergenSummary | undefined | null,
): GuestAllergens {
  const pick = (state: AllergenState) =>
    (information?.enabled ? information.results : [])
      .filter((r) => r.state === state)
      .map(({ code, name }) => ({ code: code as string | null, name }));
  const contains = pick("PRESENT");
  const mayContain = pick("MAY_CONTAIN");
  // Tags the restaurant recorded on the dish itself before the declarations existed.
  for (const name of information?.enabled ? information.legacyWarnings : [])
    if (!contains.some((a) => sameAllergen(name, a))) contains.push({ code: null, name });
  return {
    status:
      contains.length + mayContain.length > 0
        ? "DECLARED"
        : information?.enabled && information.complete && !information.offline && !information.demoCoverage
          ? "NONE_DECLARED"
          : "UNKNOWN",
    contains,
    mayContain,
  };
}

/** Add selected options; removals never subtract warnings from the base dish. */
export function combineAllergenSummaries(
  summaries: (AllergenSummary | undefined | null)[],
): AllergenSummary | undefined {
  const known = summaries.filter((s): s is AllergenSummary => !!s?.enabled);
  if (!known.length) return undefined;
  const codes = [
    ...new Set(known.flatMap((s) => s.results.map((r) => r.code))),
  ];
  const complete = summaries.every(
    (s) => s?.enabled && s.complete && !s.offline,
  );
  return {
    enabled: true,
    complete,
    reviewed: summaries.every((s) => s?.enabled && s.reviewed),
    demoCoverage: summaries.every((s) => s?.enabled && s.demoCoverage),
    capturedAt: known.map((s) => s.capturedAt).sort()[0],
    validUntil: known.flatMap(s => s.validUntil ? [s.validUntil] : []).sort()[0] ?? null,
    includesAlternatives: known.some((s) => s.includesAlternatives),
    offline: known.some((s) => s.offline),
    legacyWarnings: [...new Set(known.flatMap((s) => s.legacyWarnings))],
    results: codes.map((code) => {
      const rows = known.map((s) => s.results.find((r) => r.code === code));
      const state: AllergenState = rows.some((r) => r?.state === "PRESENT")
        ? "PRESENT"
        : rows.some((r) => r?.state === "MAY_CONTAIN")
          ? "MAY_CONTAIN"
          : complete && rows.every((r) => r?.state === "DECLARED_ABSENT")
            ? "DECLARED_ABSENT"
            : "UNKNOWN";
      return { code, name: rows.find(Boolean)!.name, state };
    }),
  };
}

/** Cached evidence never grants an absence assurance after expiry or loss of freshness. */
export function currentAllergenSummary(information: AllergenSummary | undefined, now: number, online = true): AllergenSummary | undefined {
  if (!information?.enabled) return undefined;
  const freshUntil = Math.min(Date.parse(information.capturedAt) + 30_000, information.validUntil ? Date.parse(information.validUntil) : Infinity);
  if (online && !information.offline && now < freshUntil) return information;
  return { ...information, complete: false, offline: true, results: information.results.map(r => r.state === "DECLARED_ABSENT" ? { ...r, state: "UNKNOWN" } : r) };
}
