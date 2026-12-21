import assert from "node:assert/strict";
import { test } from "node:test";
import { exclusiveCartTotals, toInclusivePrice } from "./pricing-preview.ts";

test("EXCLUSIVE menus gross up prices for display only", () => {
  assert.equal(toInclusivePrice(100, 10, "EXCLUSIVE"), 110);
  assert.equal(toInclusivePrice(100, 0, "EXCLUSIVE"), 100);
  assert.equal(toInclusivePrice(100, 10, "INCLUSIVE"), 100);
  assert.equal(toInclusivePrice(99.99, 18, "EXCLUSIVE"), 117.99);
});

test("exclusiveCartTotals computes CGST/SGST on top of pre-tax prices", () => {
  const result = exclusiveCartTotals(
    [{ unitPrice: 690, quantity: 1, taxRatePercent: 5 }],
    true,
  );
  assert.deepEqual(result, {
    subtotal: 690,
    tax: 34.5,
    cgst: 17.25,
    sgst: 17.25,
    total: 724.5,
  });
});

test("exclusiveCartTotals charges zero GST when branch does not collect GST", () => {
  const result = exclusiveCartTotals(
    [{ unitPrice: 690, quantity: 1, taxRatePercent: 5 }],
    false,
  );
  assert.deepEqual(result, {
    subtotal: 690,
    tax: 0,
    cgst: 0,
    sgst: 0,
    total: 690,
  });
});
