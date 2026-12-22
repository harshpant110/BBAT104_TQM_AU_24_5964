import test from 'node:test';
import { withCurrentBasketAllergens, type BasketLine } from './kiosk-basket.ts';
import assert from 'node:assert/strict';
import { currentAllergenSummary, combineAllergenSummaries, allergenReviewOutcomeSchema, allergenReviewSchema, allergenReviewStatusSchema, allergenSettingsSchema, type AllergenSummary } from '@nodedr-restaurant/types';

const summary = (state: 'PRESENT' | 'DECLARED_ABSENT', complete = true): AllergenSummary => ({ enabled: true, complete, results: [{ code: 'milk', name: 'Milk', state }], legacyWarnings: [], capturedAt: '2026-12-01T12:00:00Z', includesAlternatives: false });
test('a selected addition preserves its positive warning even if the base dish is absent', () => {
  assert.equal(combineAllergenSummaries([summary('DECLARED_ABSENT'), summary('PRESENT')])?.results[0].state, 'PRESENT');
});
test('missing selected option evidence and offline snapshots cannot become declared absent', () => {
  for (const option of [undefined, { ...summary('DECLARED_ABSENT'), offline: true }]) {
    const result = combineAllergenSummaries([summary('DECLARED_ABSENT'), option]);
    assert.equal(result?.complete, false);
    assert.equal(result?.results[0].state, 'UNKNOWN');
  }
});
test('the feature remains absent from older menus', () => assert.equal(combineAllergenSummaries([undefined]), undefined));
test('a review needs explicit coverage, and an enabled catalog cannot be empty or duplicated', () => {
  assert.equal(allergenReviewSchema.safeParse({ revisionId: 'v1', fingerprint: 'a'.repeat(64), coverageConfirmed: false }).success, false);
  assert.equal(allergenSettingsSchema.safeParse({ enabled: true, expectedVersion: null, reference: '', catalog: [] }).success, false);
  assert.equal(allergenSettingsSchema.safeParse({ enabled: true, expectedVersion: null, reference: '', catalog: [{ code: 'milk', name: 'Milk' }, { code: 'milk', name: 'Other' }] }).success, false);
});

test('expired, disconnected and stale evidence cannot keep an absence assurance', () => {
  const captured = Date.parse('2026-12-01T12:00:00Z');
  const evidence = summary('DECLARED_ABSENT');
  assert.equal(currentAllergenSummary(evidence, captured + 1000)?.complete, true);
  for (const [now, online, validUntil] of [[captured + 30000, true, null], [captured, false, null], [captured + 2000, true, new Date(captured + 1000).toISOString()]] as const) {
    const result = currentAllergenSummary({ ...evidence, validUntil }, now, online);
    assert.equal(result?.complete, false);
    assert.equal(result?.results[0].state, 'UNKNOWN');
  }
  assert.equal(currentAllergenSummary(summary('PRESENT'), captured + 30000)?.results[0].state, 'PRESENT');
});
test('kiosk basket evidence follows refreshed menu data and preserves price and retry fields', () => {
  const line: BasketLine = { key: 'dish:cream', menuItemId: 'dish', name: 'Pasta', modifierIds: ['cream'], modifierLabel: 'Cream', rawUnitPrice: 14, taxRatePercent: 5, quantity: 2, allergenInformation: summary('DECLARED_ABSENT') };
  const item = { id: 'dish', allergenInformation: summary('DECLARED_ABSENT'), modifierGroups: [{ modifierGroup: { modifiers: [{ id: 'cream', allergenInformation: summary('PRESENT') }] } }] };
  const projected = withCurrentBasketAllergens([line], [item])[0];
  assert.equal(projected.allergenInformation?.results[0].state, 'PRESENT');
  assert.deepEqual({ ...projected, allergenInformation: undefined }, { ...line, allergenInformation: undefined });
  assert.equal(withCurrentBasketAllergens([line], [{ id: 'dish', modifierGroups: [] }])[0].allergenInformation, undefined);
  assert.equal(withCurrentBasketAllergens([line], [ { ...item, modifierGroups: [] } ])[0].allergenInformation?.complete, false);
});
test('allergen review outcomes and dashboard statuses distinguish verification warnings', () => {
  assert.equal(allergenReviewOutcomeSchema.safeParse('REVIEWED').success, true);
  assert.equal(allergenReviewOutcomeSchema.safeParse('REVIEWED_VERIFICATION_REQUIRED').success, true);
  assert.equal(allergenReviewOutcomeSchema.safeParse('SAFE').success, false);
  assert.equal(allergenReviewStatusSchema.safeParse('PENDING_REVIEW').success, true);
  assert.equal(allergenReviewStatusSchema.safeParse('REVIEWED').success, true);
  assert.equal(allergenReviewStatusSchema.safeParse('REVIEWED_VERIFICATION_REQUIRED').success, true);
});
test('a basket line counts as reviewed only when the dish and every selected option are reviewed', () => {
  const reviewed = { ...summary('PRESENT', false), reviewed: true };
  assert.equal(combineAllergenSummaries([reviewed, reviewed])?.reviewed, true);
  assert.equal(combineAllergenSummaries([reviewed, summary('PRESENT', false)])?.reviewed, false);
  assert.equal(combineAllergenSummaries([reviewed, undefined])?.reviewed, false);
});
test('DEMO coverage survives a basket line only when the dish and every option carry it', () => {
  const demo = { ...summary('PRESENT'), reviewed: true, demoCoverage: true };
  assert.equal(combineAllergenSummaries([demo, demo])?.demoCoverage, true);
  assert.equal(combineAllergenSummaries([demo, { ...demo, demoCoverage: false }])?.demoCoverage, false);
  assert.equal(currentAllergenSummary({ ...demo, capturedAt: '2026-12-01T12:00:00Z' }, Date.parse('2026-12-02T12:00:00Z'))?.complete, false);
});
