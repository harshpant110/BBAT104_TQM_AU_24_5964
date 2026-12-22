// RestroFlow GST maths, free of I/O so the bill, the printed invoice and the
// GST reports all come from one place and can be unit-tested.
//
// Prices are tax-inclusive (see orders/pricing.ts). A line's taxable value is
// what was actually charged for it after its own item discount and its share
// of any bill-level discount, with the tax backed out at the line's rate. Tax
// on an intra-state supply is split equally into CGST and SGST (the SGST half
// takes any odd paisa); an inter-state supply carries IGST.

import {
  resolveTaxLabel,
  TAX_REGIME_PRESETS,
  type GstInvoiceType,
  type GstRegistrationStatus,
  type GstRegistrationType,
  type GstSupplyType,
  type GstTreatment,
  type GuestTaxInfo,
  type TaxMode,
  type TaxRegime,
} from '@nodedr-restaurant/types';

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

/** What guest pages need to show prices and tax exactly as the bill will (see guestBill in the shared package). */
export function guestTaxInfo(
  branch: GstBranchConfig & { taxMode: TaxMode; taxLabel: string | null },
  at = new Date(),
): GuestTaxInfo {
  return {
    taxMode: branch.taxMode,
    taxLabel: resolveTaxLabel(branch.taxRegime, branch.taxLabel),
    splitGst: TAX_REGIME_PRESETS[branch.taxRegime].splitCgstSgst,
    // Consumer prices must include the tax under VAT; India and sales-tax branches show it on the bill.
    pricesBeforeTax:
      branch.taxMode === 'EXCLUSIVE' || branch.taxRegime === 'INDIA_GST',
    collectsGst: gstChargeable(branch, at),
  };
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

// The breakup itself is shared with the guest pages (packages/types/src/pricing.ts).
export {
  gstBreakup,
  preTaxAmountOf,
  splitTax,
  type GstBreakup,
  type GstInvoiceLineInput,
  type GstRateRow,
} from '@nodedr-restaurant/types';
