import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_LINE_QUANTITY,
  addToBasket,
  basketBill,
  basketCount,
  changeQuantity,
  lineKey,
  removeItems,
  removeLine,
  toOrderItems,
} from "./kiosk-basket.ts";

const spain = { taxMode: "INCLUSIVE", taxLabel: "IVA", splitGst: false, pricesBeforeTax: false } as const;
const india = { taxMode: "EXCLUSIVE", taxLabel: "GST", splitGst: true, pricesBeforeTax: true } as const;
const pizza = {
  menuItemId: "pizza",
  name: "Margherita",
  modifierIds: ["cheese"],
  modifierLabel: "Extra cheese",
  rawUnitPrice: 9.5,
  taxRatePercent: 10,
};

test("same item + same options merges into one line; different options do not", () => {
  let b = addToBasket([], pizza);
  b = addToBasket(b, pizza);
  assert.equal(b.length, 1);
  assert.equal(b[0].quantity, 2);
  b = addToBasket(b, { ...pizza, modifierIds: ["thin"], modifierLabel: "Thin" });
  assert.equal(b.length, 2);
});

test("modifier order does not create a second line", () => {
  assert.equal(lineKey("a", ["x", "y"]), lineKey("a", ["y", "x"]));
});

test("quantity changes are bounded and reaching zero removes the line", () => {
  let b = addToBasket([], pizza);
  const key = b[0].key;
  b = changeQuantity(b, key, MAX_LINE_QUANTITY + 5);
  assert.equal(b[0].quantity, MAX_LINE_QUANTITY);
  b = changeQuantity(b, key, -MAX_LINE_QUANTITY);
  assert.equal(b.length, 0);
  assert.deepEqual(changeQuantity(b, "missing", -1), []);
});

test("totals round to cents without floating-point drift", () => {
  let b = addToBasket([], { ...pizza, rawUnitPrice: 0.1, modifierIds: [] });
  b = changeQuantity(b, b[0].key, 2); // 3 x 0.10
  assert.equal(basketBill(b, spain).total, 0.3);
  assert.equal(basketCount(b), 3);
});

test("a VAT menu keeps its tax inside the price", () => {
  const bill = basketBill(addToBasket([], { ...pizza, rawUnitPrice: 11 }), spain);
  assert.deepEqual([bill.subtotal, bill.tax, bill.total], [11, 1, 11]);
});

test("a GST basket shows prices before tax, CGST and SGST per rate, and then the total", () => {
  let b = addToBasket([], { ...pizza, rawUnitPrice: 345.5, taxRatePercent: 5 });
  b = changeQuantity(b, b[0].key, 2);
  b = addToBasket(b, { ...pizza, menuItemId: "cola", name: "Cola", rawUnitPrice: 99.99, taxRatePercent: 18 });
  const bill = basketBill(b, { ...india, serviceChargePercent: "5", serviceChargeFlat: "0" });
  assert.deepEqual(bill.lines.map((l) => [l.unitPrice, l.amount]), [[345.5, 1036.5], [99.99, 99.99]]);
  assert.equal(bill.subtotal, 1136.49);
  assert.deepEqual(bill.taxes.map((x) => [x.label, x.ratePercent]), [["CGST", 2.5], ["SGST", 2.5], ["CGST", 9], ["SGST", 9]]);
  const taxes = bill.taxes.reduce((s, x) => s + x.amount, 0);
  assert.equal(Math.round(taxes * 100), Math.round(bill.tax * 100));
  assert.equal(Math.round((bill.subtotal + bill.tax + bill.serviceCharge) * 100), Math.round(bill.total * 100));
});

test("removing unavailable items drops every line of that item", () => {
  let b = addToBasket([], pizza);
  b = addToBasket(b, { ...pizza, modifierIds: [], modifierLabel: "" });
  b = addToBasket(b, { ...pizza, menuItemId: "cola", name: "Cola", modifierIds: [] });
  assert.deepEqual(
    removeItems(b, ["pizza"]).map((l) => l.menuItemId),
    ["cola"],
  );
});

const weighed = { ...pizza, weightGrams: 500, grossWeightGrams: 520, tareWeightGrams: 20 };

test("weighed lines cannot be incremented past quantity 1", () => {
  const b = addToBasket([], weighed);
  assert.equal(b[0].quantity, 1);
  assert.deepEqual(changeQuantity(b, b[0].key, 1), b);
  assert.equal(changeQuantity(b, b[0].key, 1)[0].quantity, 1);
  // Decrement still removes the (quantity-1) weighed line.
  assert.deepEqual(changeQuantity(b, b[0].key, -1), []);
});

test("repeated identical weighings get distinct keys so removal hits one line only", () => {
  let b = addToBasket([], weighed);
  b = addToBasket(b, weighed);
  b = addToBasket(b, weighed);
  assert.equal(b.length, 3);
  assert.equal(new Set(b.map((l) => l.key)).size, 3);
  assert.equal(b[0].key, lineKey(weighed.menuItemId, weighed.modifierIds, weighed));
  assert.ok(b.every((l) => l.quantity === 1));
  const afterRemove = removeLine(b, b[1].key);
  assert.equal(afterRemove.length, 2);
  assert.ok(!afterRemove.some((l) => l.key === b[1].key));
});

test("order payload carries only ids and quantities, never prices", () => {
  const items = toOrderItems(addToBasket([], pizza));
  assert.deepEqual(items, [{ menuItemId: "pizza", quantity: 1, modifierIds: ["cheese"] }]);
});
