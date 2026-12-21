import {
  resolveAllergens,
  type AllergenGraph,
  type AllergenNode,
  type EvidenceReview,
} from '../modules/allergens/allergen-resolver';
import { isDemoReviewDone, planDemoReviews } from './demo-allergen-review-plan';

const NOW = new Date('2026-12-21T12:00:00Z');
const node = (key: string, deps: string[] = []): AllergenNode => ({
  key,
  name: key,
  active: true,
  identity: { name: key },
  dependencies: deps.map((d) => ({ key: d, kind: 'ingredient' })),
  legacy: [],
  observedSupplierIds: [],
  unknownProvenance: false,
  revisions: [
    {
      id: `${key}-v1`,
      parentIds: [],
      sourceScope: 'Whole product',
      sources: [
        {
          reference: 'Demo recipe',
          evidenceDate: '2026-12-21',
          supplierId: null,
          results: { milk: 'PRESENT', eggs: 'UNKNOWN' },
        },
      ],
    },
  ],
  reviews: [],
});
const graph = (...nodes: AllergenNode[]): AllergenGraph => ({
  enabled: true,
  catalogVersion: 'v1',
  catalog: [
    { code: 'milk', name: 'Milk' },
    { code: 'eggs', name: 'Eggs' },
  ],
  nodes: Object.fromEntries(nodes.map((n) => [n.key, n])),
});
/** What AllergensService.review appends for a demo-coverage review (append-only). */
function record(
  g: AllergenGraph,
  key: string,
  outcome: EvidenceReview['outcome'],
  demoCoverage = true,
) {
  const current = resolveAllergens(g, key, NOW);
  g.nodes[key].reviews.push({
    id: `${key}-review-${g.nodes[key].reviews.length}`,
    revisionId: current.heads[0],
    parentIds: current.reviewHeads,
    fingerprint: current.fingerprint,
    coverageConfirmed: true,
    outcome,
    demoCoverage,
    reviewedAt: NOW.toISOString(),
    nextReviewAt: null,
  });
}
/** Runs the script's loop against the in-memory graph; returns reviews recorded. */
function run(g: AllergenGraph) {
  let recorded = 0;
  for (let pass = 0; pass < 10; pass++) {
    const { ready } = planDemoReviews(g, NOW);
    if (!ready.length) break;
    for (const step of ready) record(g, step.key, step.expectedOutcome);
    recorded += ready.length;
  }
  return recorded;
}

describe('demo allergen review plan', () => {
  it('counts demo coverage as done only with outcome REVIEWED', () => {
    const base = { demoCoverage: true } as EvidenceReview;
    expect(
      isDemoReviewDone({ ...base, outcome: 'REVIEWED_VERIFICATION_REQUIRED' }),
    ).toBe(false);
    expect(isDemoReviewDone({ ...base, outcome: 'REVIEWED' })).toBe(true);
    expect(
      isDemoReviewDone({ ...base, demoCoverage: false, outcome: 'REVIEWED' }),
    ).toBe(false);
    expect(isDemoReviewDone(null)).toBe(false);
  });

  it('corrects demo-covered reviews stuck at verification required, components first, then stops', () => {
    const g = graph(node('ing'), node('dish', ['ing']));
    // The deployed state: demo-covered reviews whose stored outcome is VR.
    record(g, 'ing', 'REVIEWED_VERIFICATION_REQUIRED');
    record(g, 'dish', 'REVIEWED_VERIFICATION_REQUIRED');
    expect(resolveAllergens(g, 'dish', NOW).reviewStatus).toBe(
      'REVIEWED_VERIFICATION_REQUIRED',
    );
    const first = planDemoReviews(g, NOW);
    expect(first.ready.map((s) => s.key)).toEqual(['ing']);
    expect(first.waiting).toEqual(['dish']);
    expect(first.ready[0].expectedOutcome).toBe('REVIEWED');

    // Correcting the component invalidates the old dish review; the dish follows next pass.
    expect(run(g)).toBe(2);
    for (const key of ['ing', 'dish']) {
      const r = resolveAllergens(g, key, NOW);
      expect(r.reviewStatus).toBe('REVIEWED');
      expect(r.summary.complete).toBe(true);
      expect(r.summary.results.map((x) => x.state)).toEqual([
        'PRESENT',
        'UNKNOWN',
      ]);
    }
    // History kept: the stuck reviews are still there, as parents of the corrections.
    expect(g.nodes.dish.reviews).toHaveLength(2);
    expect(g.nodes.dish.reviews[0].outcome).toBe(
      'REVIEWED_VERIFICATION_REQUIRED',
    );
    expect(run(g)).toBe(0);
  });

  it('does not re-review a demo-covered subject that would still need verification', () => {
    const g = graph(node('ing'), node('dish', ['ing']));
    g.nodes.ing.revisions[0].sourceScope = ' ';
    expect(run(g)).toBe(1);
    expect(resolveAllergens(g, 'ing', NOW).reviewStatus).toBe(
      'REVIEWED_VERIFICATION_REQUIRED',
    );
    const plan = planDemoReviews(g, NOW);
    expect(plan.ready).toEqual([]);
    expect(plan.blocked.map((b) => b.key)).toEqual(['ing']);
    expect(plan.blocked[0].reasons.join(' ')).toContain(
      'Missing source coverage',
    );
    expect(plan.waiting).toEqual(['dish']);
    expect(run(g)).toBe(0);
  });
});
