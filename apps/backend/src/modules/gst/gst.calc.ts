// RestroFlow GST maths, free of I/O so the bill, the printed invoice and the
// GST reports all come from one place and can be unit-tested.
//
// Prices are tax-inclusive (see orders/pricing.ts). A line's taxable value is
// what was actually charged for it after its own item discount and its share
// of any bill-level discount, with the tax backed out at the line's rate. Tax
// on an intra-state supply is split equally into CGST and SGST (the SGST half
// takes any odd paisa); an inter-state supply carries IGST.

import type {
  GstInvoiceType,
  GstRegistrationStatus,
  GstRegistrationType,
  GstSupplyType,
  GstTreatment,
  TaxRegime,
} from '@nodedr-restaurant/types';
import { round2 } from '../../common/money';

export interface GstBranchConfig {
  taxRegime: TaxRegime;
  gstRegistrationStatus: GstRegistrationStatus | null;
  gstRegistrationType: GstRegistrationType | null;
  gstEffectiveDate: Date | null;
}

/**
 * Whether GST is collected on a bill raised at `at`.
 * - Outside India GST, or GST status never set: yes (the behaviour before GST management).
 * - Unregistered: no (a person who is not registered may not collect tax).
 * - Composition scheme: no (bill of supply, tax paid by the business itself).
 * - Registered (regular) before the effective date of registration: no.
 */
export function gstChargeable(branch: GstBranchConfig, at: Date): boolean {
  if (branch.taxRegime !== 'INDIA_GST') return true;
  if (branch.gstRegistrationStatus == null) return true;
  if (branch.gstRegistrationStatus === 'UNREGISTERED') return false;
  if (branch.gstRegistrationType === 'COMPOSITION') return false;
  if (branch.gstEffectiveDate && at < branch.gstEffectiveDate) return false;
  return true;
}

/** The document a new bill is issued as; null = a plain bill (no GST registration recorded). */
export function gstInvoiceTypeFor(
  branch: GstBranchConfig,
  at: Date,
): GstInvoiceType | null {
  if (
    branch.taxRegime !== 'INDIA_GST' ||
    branch.gstRegistrationStatus !== 'REGISTERED'
  )
    return null;
  if (branch.gstRegistrationType === 'COMPOSITION') return 'BILL_OF_SUPPLY';
  return gstChargeable(branch, at) ? 'TAX_INVOICE' : null;
}

/** Rate that goes onto a new bill line for an item. */
export function effectiveItemTaxRate(
  itemRatePercent: number,
  treatment: GstTreatment | null | undefined,
  chargeable: boolean,
): number {
  if (!chargeable) return 0;
  if (treatment && treatment !== 'TAXABLE') return 0;
  return itemRatePercent;
}

export function supplyTypeFor(
  supplierStateCode: string | null | undefined,
  placeOfSupplyStateCode: string | null | undefined,
): GstSupplyType {
  return supplierStateCode &&
    placeOfSupplyStateCode &&
    supplierStateCode !== placeOfSupplyStateCode
    ? 'INTER_STATE'
    : 'INTRA_STATE';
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
  if (supplyType === 'INTER_STATE') return { cgst: 0, sgst: 0, igst: tax };
  const cgst = round2(Math.floor(Math.round(tax * 100) / 2) / 100);
  return { cgst, sgst: round2(tax - cgst), igst: 0 };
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
  const rate = taxRatePercent / 100;
  if (!(rate > 0)) return round2(lineTotalInclusive);
  const tax = round2(lineTotalInclusive - lineTotalInclusive / (1 + rate));
  return round2(lineTotalInclusive - tax);
}

/**
 * Rate-wise (and HSN/SAC-wise) GST breakup of one bill.
 * `orderDiscountAmount` is Order.discountAmount, which already includes the item discounts.
 * `factor` scales everything (1 - refunded share) for reports; 1 on an invoice.
 */
export function gstBreakup(
  lines: GstInvoiceLineInput[],
  orderDiscountAmount: number,
  supplyType: GstSupplyType,
  factor = 1,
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
    const total = charged[i] * billFactor * factor;
    const rate = l.taxRatePercent;
    const tax = rate > 0 ? (total * rate) / (100 + rate) : 0;
    const treatment: GstTreatment = l.treatment ?? 'TAXABLE';
    const hsn = l.hsnSac ?? null;
    const key = `${rate}|${hsn ?? ''}|${treatment}`;
    const g = groups.get(key) ?? { rate, hsn, treatment, total: 0, tax: 0 };
    g.total += total;
    g.tax += tax;
    groups.set(key, g);
  });

  const rows: GstRateRow[] = [...groups.values()]
    .sort(
      (a, b) =>
        a.rate - b.rate ||
        (a.hsn ?? '').localeCompare(b.hsn ?? '') ||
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
    k: 'taxableValue' | 'cgst' | 'sgst' | 'igst' | 'tax' | 'total',
  ) => round2(rows.reduce((a, r) => a + r[k], 0));
  return {
    supplyType,
    rows,
    taxableValue: sum('taxableValue'),
    cgst: sum('cgst'),
    sgst: sum('sgst'),
    igst: sum('igst'),
    tax: sum('tax'),
    total: sum('total'),
  };
}
