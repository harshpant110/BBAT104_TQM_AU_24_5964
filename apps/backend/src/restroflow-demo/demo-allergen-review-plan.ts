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
