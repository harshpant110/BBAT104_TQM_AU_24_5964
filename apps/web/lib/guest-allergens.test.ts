import assert from "node:assert/strict";
import { test } from "node:test";
import { guestAllergens, type AllergenState, type AllergenSummary } from "@nodedr-restaurant/types";
import { allergenConcerns } from "./guest-allergens.ts";

const NAMES: Record<string, string> = { milk: "Milk & dairy", peanuts: "Peanuts", soy: "Soy", gluten: "Cereals containing gluten" };
const summary = (states: Record<string, AllergenState>, more: Partial<AllergenSummary> = {}): AllergenSummary => ({
  enabled: true, complete: true, legacyWarnings: [], capturedAt: "2026-12-22T10:00:00Z", includesAlternatives: false,
  results: Object.entries(states).map(([code, state]) => ({ code, name: NAMES[code], state })), ...more,
});
const t = (key: string, vars: Record<string, string | number> = {}) => key.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k]));
const names = (s?: AllergenSummary) => guestAllergens(s).contains.map((a) => a.name).join(", ");
const warning = (s: AllergenSummary) => allergenConcerns(guestAllergens(s).contains, t, "en");

test("one declared allergen is named, with the people it can affect", () => {
  const s = summary({ milk: "PRESENT", peanuts: "DECLARED_ABSENT" });
  assert.equal(names(s), "Milk & dairy");
  assert.equal(warning(s), "May affect customers with milk allergies or lactose intolerance.");
});

test("several declared allergens are listed in order, and the warning covers each of them", () => {
  const s = summary({ milk: "PRESENT", peanuts: "PRESENT", soy: "PRESENT" });
  assert.equal(names(s), "Milk & dairy, Peanuts, Soy");
  assert.equal(warning(s), "May affect customers with milk allergies, lactose intolerance, or allergies to peanuts and soy.");
});

test("the warning fits the allergen instead of repeating the one for milk", () => {
  assert.equal(warning(summary({ peanuts: "PRESENT" })), "May affect customers with allergies to peanuts.");
  assert.equal(warning(summary({ gluten: "PRESENT" })), "May affect customers with gluten intolerance or coeliac disease.");
});

test("nothing to show: none declared and missing information stay apart", () => {
  const none = summary({ milk: "DECLARED_ABSENT" });
  assert.equal(guestAllergens(none).status, "NONE_DECLARED");
  for (const missing of [undefined, summary({ milk: "UNKNOWN" }, { complete: false }), summary({ milk: "UNKNOWN" }, { demoCoverage: true }), { ...none, offline: true }, { ...none, enabled: false }])
    assert.equal(guestAllergens(missing).status, "UNKNOWN");
  for (const s of [none, undefined]) assert.equal(names(s), "");
});

test("a tag recorded on the dish itself counts once", () => {
  const s = summary({ milk: "PRESENT" }, { legacyWarnings: ["milk", "Mustard"] });
  assert.equal(names(s), "Milk & dairy, Mustard");
});
