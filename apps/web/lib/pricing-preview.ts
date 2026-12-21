// Client-side PREVIEW ONLY, mirrors backend/src/modules/orders/pricing.ts.
// The server always recomputes and is authoritative — this exists purely so
// the POS screen can show a live running total while building the cart.
// Keep this in sync with the backend file if the tax model ever changes;
// see ARCHITECTURE.md for why prices are tax-inclusive.

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Mirror of backend toEffectiveInclusiveUnitPrice. An EXCLUSIVE menu stores
 * pre-tax prices, so every preview must gross them up before showing them or
 * the screen disagrees with the bill the server produces.
 */
export function toInclusivePrice(
  rawPrice: number,
  taxRatePercent: number,
  taxMode: "INCLUSIVE" | "EXCLUSIVE",
): number {
  if (taxMode === "EXCLUSIVE" && taxRatePercent > 0) {
    return round2(rawPrice * (1 + taxRatePercent / 100));
  }
  return round2(rawPrice);
}

export function lineTotal(unitPriceInclusive: number, quantity: number): number {
  return round2(unitPriceInclusive * quantity);
}

export function subtotalOf(lines: number[]): number {
  return round2(lines.reduce((sum, l) => sum + l, 0));
}

export interface ExclusiveCartPreview {
  subtotal: number;
  tax: number;
  cgst: number;
  sgst: number;
  total: number;
}

/**
 * Mirror of backend EXCLUSIVE GST calculation for the POS cart preview.
 * Pre-tax line totals are kept as entered; GST is computed on top per line
 * and split 50/50 into CGST and SGST (SGST takes any odd paisa, matching
 * backend/src/modules/gst/gst.calc.ts splitTax).
 */
export function exclusiveCartTotals(
  lines: { unitPrice: number; quantity: number; taxRatePercent?: number }[],
  collectsGst = true,
): ExclusiveCartPreview {
  let subtotal = 0;
  let tax = 0;
  for (const line of lines) {
    const base = round2(line.unitPrice * line.quantity);
    subtotal = round2(subtotal + base);
    const rate = collectsGst ? Math.max(Number(line.taxRatePercent ?? 0), 0) : 0;
    if (rate > 0) {
      tax = round2(tax + round2((base * rate) / 100));
    }
  }
  const cgst = round2(Math.floor(Math.round(tax * 100) / 2) / 100);
  const sgst = round2(tax - cgst);
  return {
    subtotal,
    tax,
    cgst,
    sgst,
    total: round2(subtotal + tax),
  };
}
