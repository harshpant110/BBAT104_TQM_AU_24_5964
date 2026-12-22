import type { AllergenSourceDto } from '@nodedr-restaurant/types';
import {
  createAllergenResolver,
  previewReviewOutcome,
  type AllergenGraph,
  type EvidenceReview,
} from '../modules/allergens/allergen-resolver';

/** DEMO ONLY: a subject is finished when its current review is demo-covered AND recorded as REVIEWED. */
export function isDemoReviewDone(review: EvidenceReview | null | undefined) {
  return review?.demoCoverage === true && review.outcome === 'REVIEWED';
}

export interface DemoReviewStep {
  key: string;
  revisionId: string;
  expectedReviewHeads: string[];
  fingerprint: string;
  expectedOutcome: 'REVIEWED' | 'REVIEWED_VERIFICATION_REQUIRED';
}

/**
 * Which active subjects the demo script should review now. A subject is ready once every
 * component is done. One that already holds a demo-coverage review is reviewed again only
 * when the new review would record REVIEWED, so re-runs never add history that changes nothing.
 */
export function planDemoReviews(graph: AllergenGraph, now = new Date()) {
  const resolve = createAllergenResolver(graph, now);
  const done = (key: string) => isDemoReviewDone(resolve(key).review);
  const ready: DemoReviewStep[] = [];
  const waiting: string[] = [];
  const blocked: { key: string; reasons: string[] }[] = [];
  for (const node of Object.values(graph.nodes)) {
    if (!node.active || done(node.key)) continue;
    const current = resolve(node.key);
    if (current.heads.length !== 1) {
      blocked.push({ key: node.key, reasons: current.reasons });
      continue;
    }
    if (!node.dependencies.every((d) => done(d.key))) {
      waiting.push(node.key);
      continue;
    }
    const expectedOutcome = previewReviewOutcome(
      graph,
      node.key,
      now,
      null,
      true,
    );
    if (current.review?.demoCoverage && expectedOutcome !== 'REVIEWED') {
      blocked.push({ key: node.key, reasons: current.reasons });
      continue;
    }
    ready.push({
      key: node.key,
      revisionId: current.heads[0],
      expectedReviewHeads: current.reviewHeads,
      fingerprint: current.fingerprint,
      expectedOutcome,
    });
  }
  return { ready, waiting, blocked };
}

export const EARLIER_LIST = 'Declaration uses an earlier allergen list';

/**
 * DEMO ONLY: the sources of a declaration recorded against an earlier version of the
 * branch allergen list, carried unchanged onto the current version. Refuses when the
 * list's allergen codes changed (a real list change needs real revalidation) or a
 * source's results could not be read. Never adds or changes an allergen result.
 */
export function revalidatedSources(
  recordedCatalog: { code: string }[],
  currentCatalog: { code: string }[],
  sources: AllergenSourceDto[],
): { sources: AllergenSourceDto[] } | { refused: string } {
  const recorded = new Set(recordedCatalog.map((a) => a.code));
  const current = new Set(currentCatalog.map((a) => a.code));
  const added = [...current].filter((c) => !recorded.has(c));
  const removed = [...recorded].filter((c) => !current.has(c));
  if (added.length || removed.length)
    return {
      refused: `allergen list codes changed (added: ${added.join(', ') || 'none'}; removed: ${removed.join(', ') || 'none'})`,
    };
  if (
    !sources.length ||
    sources.some((s) => [...current].some((c) => !(c in s.results)))
  )
    return { refused: 'a source has no result for every allergen' };
  return { sources: sources.map((s) => ({ ...s })) };
}
