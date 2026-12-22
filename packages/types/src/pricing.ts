import type { GstSupplyType, GstTreatment } from "./gst";
import type { TaxMode } from "./tax";

// Price and tax arithmetic, free of I/O. The API prices every order with it and
// the web app previews the same basket with it, so a menu price, a cart, the
// bill and the printed invoice cannot drift apart. The server stays
// authoritative: a client-side result is only ever a preview.
//
// Stored amounts (OrderItem.lineTotal, Order.totalAmount) are always what the
// guest pays, tax included. Branch.taxMode says what a MENU price means:
// INCLUSIVE prices have the tax inside, EXCLUSIVE prices are before tax.

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function toEffectiveInclusiveUnitPrice(
  rawUnitPrice: number,
  taxRatePercent: number,
  taxMode: TaxMode,
): number {
  if (taxMode === "EXCLUSIVE" && taxRatePercent > 0) {
    return round2(rawUnitPrice * (1 + taxRatePercent / 100));
  }
  return round2(rawUnitPrice);
}

export interface PricedLineInput {
  quantity: number;
  unitPriceInclusive: number; // menuItem.price + sum(selected modifier.priceAdjustment)
  taxRatePercent: number;
}

export interface PricedLine {
  lineTotal: number; // inclusive
  taxAmount: number; // informational breakup only, already inside lineTotal
}

export function priceLine(input: PricedLineInput): PricedLine {
  const lineTotal = round2(input.unitPriceInclusive * input.quantity);
  const rate = input.taxRatePercent / 100;
  const taxAmount = rate > 0 ? round2(lineTotal - lineTotal / (1 + rate)) : 0;
  return { lineTotal, taxAmount };
}

/**
 * A line straight from its menu price (add-ons included). In EXCLUSIVE mode the
 * tax is worked out once on price x quantity, never on a rounded per-unit
 * price: 3 x 33.33 at 5% is 99.99 + 5.00, not 3 x 35.00. priceLine and
 * preTaxAmountOf recover exactly the same split from the stored line total.
 */
export function priceMenuLine(
  rawUnitPrice: number,
  quantity: number,
  taxRatePercent: number,
  taxMode: TaxMode,
): PricedLine {
  if (taxMode === "EXCLUSIVE" && taxRatePercent > 0) {
    const base = round2(rawUnitPrice * quantity);
    const taxAmount = round2((base * taxRatePercent) / 100);
    return { lineTotal: round2(base + taxAmount), taxAmount };
  }
  return priceLine({
    quantity,
    unitPriceInclusive: round2(rawUnitPrice),
    taxRatePercent,
  });
}

/**
 * Pre-tax amount backed out from a tax-inclusive line total.
 * In EXCLUSIVE mode, OrderItem.lineTotal stores the grossed-up total
 * (e.g. ₹690 @ 5% → ₹724.50); this recovers ₹690.00 consistently regardless
 * of whether a discount was later applied to the bill.
 */
export function preTaxAmountOf(
  lineTotalInclusive: number,
  taxRatePercent: number,
): number {
  const { lineTotal, taxAmount } = priceLine({
    quantity: 1,
    unitPriceInclusive: lineTotalInclusive,
    taxRatePercent,
  });
  return round2(lineTotal - taxAmount);
}

export interface GstInvoiceLineInput {
  /** Tax-inclusive line total as stored on the order item (before the item discount). */
  lineTotal: number;
  /** Item discount on this line (OrderItem.discountAmount). */
  discountAmount?: number;
  taxRatePercent: number;
  hsnSac?: string | null;
  treatment?: GstTreatment | null;
}

export interface GstRateRow {
  ratePercent: number;
  hsnSac: string | null;
  treatment: GstTreatment;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
  total: number;
}

export interface GstBreakup {
  supplyType: GstSupplyType;
  rows: GstRateRow[];
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
  total: number;
}

export function splitTax(
  tax: number,
  supplyType: GstSupplyType,
): { cgst: number; sgst: number; igst: number } {
  if (supplyType === "INTER_STATE") return { cgst: 0, sgst: 0, igst: tax };
  const cgst = round2(Math.floor(Math.round(tax * 100) / 2) / 100);
  return { cgst, sgst: round2(tax - cgst), igst: 0 };
}

/**
 * Rate-wise (and HSN/SAC-wise) GST breakup of one bill.
 * `orderDiscountAmount` is Order.discountAmount, which already includes the item discounts.
 * `factor` scales everything (1 - refunded share) for reports; 1 on an invoice.
 * `lineRounded` adds up the tax of each line as it was rounded when the order was priced, so the breakup equals
 * Order.taxAmount to the paisa. Only for orders with Order.taxModeSnapshot: older bills keep the breakup they were
 * printed with. A bill-level discount or a refund is spread over the lines, so those are rounded per rate as before.
 */
export function gstBreakup(
  lines: GstInvoiceLineInput[],
  orderDiscountAmount: number,
  supplyType: GstSupplyType,
  factor = 1,
  lineRounded = false,
): GstBreakup {
  const charged = lines.map((l) =>
    Math.max(0, l.lineTotal - (l.discountAmount ?? 0)),
  );
  const chargedTotal = charged.reduce((a, b) => a + b, 0);
  const itemDiscounts = lines.reduce((a, l) => a + (l.discountAmount ?? 0), 0);
  const billDiscount = Math.max(0, orderDiscountAmount - itemDiscounts);
  const billFactor =
    chargedTotal > 0
      ? Math.max(0, chargedTotal - billDiscount) / chargedTotal
      : 0;
  const perLine = lineRounded && factor === 1 && round2(billDiscount) === 0;

  const groups = new Map<
    string,
    {
      rate: number;
      hsn: string | null;
      treatment: GstTreatment;
      total: number;
      tax: number;
    }
  >();
  lines.forEach((l, i) => {
    const total = perLine ? round2(charged[i]) : charged[i] * billFactor * factor;
    const rate = l.taxRatePercent;
    const tax = perLine
      ? priceLine({ quantity: 1, unitPriceInclusive: total, taxRatePercent: rate }).taxAmount
      : rate > 0
        ? (total * rate) / (100 + rate)
        : 0;
    const treatment: GstTreatment = l.treatment ?? "TAXABLE";
    const hsn = l.hsnSac ?? null;
    const key = `${rate}|${hsn ?? ""}|${treatment}`;
    const g = groups.get(key) ?? { rate, hsn, treatment, total: 0, tax: 0 };
    g.total += total;
    g.tax += tax;
    groups.set(key, g);
  });

  const rows: GstRateRow[] = [...groups.values()]
    .sort(
      (a, b) =>
        a.rate - b.rate ||
        (a.hsn ?? "").localeCompare(b.hsn ?? "") ||
        a.treatment.localeCompare(b.treatment),
    )
    .map((g) => {
      const tax = round2(g.tax);
      const total = round2(g.total);
      return {
        ratePercent: g.rate,
        hsnSac: g.hsn,
        treatment: g.treatment,
        taxableValue: round2(total - tax),
        ...splitTax(tax, supplyType),
        tax,
        total,
      };
    });
  const sum = (
    k: "taxableValue" | "cgst" | "sgst" | "igst" | "tax" | "total",
  ) => round2(rows.reduce((a, r) => a + r[k], 0));
  return {
    supplyType,
    rows,
    taxableValue: sum("taxableValue"),
    cgst: sum("cgst"),
    sgst: sum("sgst"),
    igst: sum("igst"),
    tax: sum("tax"),
    total: sum("total"),
  };
}

// ------------------------------------------------------------ guest-facing bill

/** What a guest page needs to know about a branch's tax to show prices the way the bill will. */
export interface GuestTaxInfo {
  taxMode: TaxMode;
  taxLabel: string;
  /** India: the tax is shown as CGST + SGST (or IGST). */
  splitGst: boolean;
  /** Guests see prices before tax, with the tax itemised on the bill. */
  pricesBeforeTax: boolean;
  /** False when this restaurant may not charge GST now (unregistered, composition, not yet effective). */
  collectsGst: boolean;
}

/**
 * The price a guest sees for one unit. `taxRatePercent` must be the rate the bill will use (0 when no tax is charged).
 * An EXCLUSIVE menu price is shown as entered; an INCLUSIVE one has its tax taken out.
 */
export function guestUnitPrice(
  rawUnitPrice: number,
  taxRatePercent: number,
  info: Pick<GuestTaxInfo, "taxMode" | "pricesBeforeTax">,
): number {
  if (!info.pricesBeforeTax)
    return toEffectiveInclusiveUnitPrice(rawUnitPrice, taxRatePercent, info.taxMode);
  return info.taxMode === "EXCLUSIVE"
    ? round2(rawUnitPrice)
    : preTaxAmountOf(rawUnitPrice, taxRatePercent);
}

export interface GuestBill {
  /** Items, subtotal and discount are before tax; the tax rows are added to reach the total. */
  pricesBeforeTax: boolean;
  lines: { name: string; quantity: number; unitPrice: number; amount: number }[];
  subtotal: number;
  discount: number;
  /** One entry per tax component and rate. */
  taxes: { label: string; ratePercent: number; amount: number }[];
  tax: number;
  serviceCharge: number;
  deliveryFee: number;
  tip: number;
  loyaltyDiscount: number;
  total: number;
}

export interface GuestBillInput {
  lines: (GstInvoiceLineInput & { name: string; quantity: number })[];
  info: Pick<GuestTaxInfo, "taxLabel" | "splitGst" | "pricesBeforeTax">;
  supplyType?: GstSupplyType | null;
  /** Order.discountAmount: tax-inclusive, item discounts included. */
  discountAmount?: number;
  serviceCharge?: number;
  deliveryFee?: number;
  tip?: number;
  loyaltyDiscount?: number;
  /** See gstBreakup. */
  lineRounded?: boolean;
}

/** One bill as a guest reads it. Works on a basket (preview) and on a stored order alike. */
export function guestBill(input: GuestBillInput): GuestBill {
  const { info } = input;
  const discountAmount = round2(input.discountAmount ?? 0);
  const supplyType = input.supplyType ?? "INTRA_STATE";
  // Same rate on two HSN codes is one line for the guest.
  const b = gstBreakup(
    input.lines.map((l) => ({ ...l, hsnSac: null })),
    discountAmount,
    supplyType,
    1,
    input.lineRounded,
  );
  const lines = input.lines.map((l) => {
    const amount = info.pricesBeforeTax
      ? preTaxAmountOf(l.lineTotal, l.taxRatePercent)
      : round2(l.lineTotal);
    return {
      name: l.name,
      quantity: l.quantity,
      unitPrice: round2(amount / (l.quantity || 1)),
      amount,
    };
  });
  const gross = round2(input.lines.reduce((s, l) => s + l.lineTotal, 0));
  const net = round2(gross - discountAmount);
  // Without a discount the subtotal is what is left after the tax, so subtotal + tax is always the total.
  const subtotal = !info.pricesBeforeTax
    ? gross
    : discountAmount > 0
      ? round2(lines.reduce((s, l) => s + l.amount, 0))
      : round2(net - b.tax);
  const discount = info.pricesBeforeTax
    ? Math.max(0, round2(subtotal - (net - b.tax)))
    : discountAmount;
  const taxes: GuestBill["taxes"] = [];
  const add = (label: string, ratePercent: number, amount: number) => {
    if (!(amount > 0)) return;
    const same = taxes.find((t) => t.label === label && t.ratePercent === ratePercent);
    if (same) same.amount = round2(same.amount + amount);
    else taxes.push({ label, ratePercent, amount });
  };
  for (const r of b.rows) {
    if (!info.splitGst) add(info.taxLabel, r.ratePercent, r.tax);
    else {
      add("CGST", r.ratePercent / 2, r.cgst);
      add("SGST", r.ratePercent / 2, r.sgst);
      add("IGST", r.ratePercent, r.igst);
    }
  }
  const serviceCharge = round2(input.serviceCharge ?? 0);
  const deliveryFee = round2(input.deliveryFee ?? 0);
  const tip = round2(input.tip ?? 0);
  const loyaltyDiscount = round2(input.loyaltyDiscount ?? 0);
  return {
    pricesBeforeTax: info.pricesBeforeTax,
    lines,
    subtotal,
    discount,
    taxes,
    tax: b.tax,
    serviceCharge,
    deliveryFee,
    tip,
    loyaltyDiscount,
    total: round2(net + serviceCharge + deliveryFee + tip - loyaltyDiscount),
  };
}

/** The guest's basket priced as the server will price it. */
export function guestBasketBill(
  basket: { name: string; quantity: number; rawUnitPrice: number; taxRatePercent: number }[],
  info: Pick<GuestTaxInfo, "taxMode" | "taxLabel" | "splitGst" | "pricesBeforeTax">,
  charge: { percent?: number | string; flat?: number | string } = {},
): GuestBill {
  const lines = basket.map((l) => ({
    name: l.name,
    quantity: l.quantity,
    taxRatePercent: l.taxRatePercent,
    lineTotal: priceMenuLine(l.rawUnitPrice, l.quantity, l.taxRatePercent, info.taxMode).lineTotal,
  }));
  return guestBill({
    lines,
    info,
    lineRounded: true,
    serviceCharge: serviceChargeOn(
      round2(lines.reduce((s, l) => s + l.lineTotal, 0)),
      Number(charge.percent ?? 0),
      Number(charge.flat ?? 0),
    ),
  });
}

/** Percentage of the discounted subtotal plus a flat amount; nothing on an empty bill. */
export function serviceChargeOn(
  discountedSubtotal: number,
  percent: number,
  flat: number,
): number {
  // Sanitized here (not just at call sites) so a missing/NaN config value
  // can never poison totals into NaN.
  const p = Math.max(Number(percent) || 0, 0);
  const f = Math.max(Number(flat) || 0, 0);
  return discountedSubtotal > 0
    ? round2((discountedSubtotal * p) / 100) + round2(f)
    : 0;
}
