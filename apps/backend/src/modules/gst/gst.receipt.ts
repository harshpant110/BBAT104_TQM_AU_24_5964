// What a printed bill says about GST, shared by the HTML receipt and the
// thermal (ESC/POS) receipt so both print the same thing.

import {
  gstStateName,
  type GstInvoiceType,
  type GstRegistrationStatus,
  type GstSupplyType,
  type GstTreatment,
} from '@nodedr-restaurant/types';
import { gstBreakup } from './gst.calc';

export interface ReceiptGst {
  invoiceType: GstInvoiceType | null;
  /** Branch registration status now (null = never set: legacy receipt). */
  registrationStatus: GstRegistrationStatus | null;
  supplierGstin: string | null;
  supplierStateCode: string | null;
  placeOfSupplyStateCode: string | null;
  supplyType: GstSupplyType | null;
  /** Itemise the tax as each line was rounded (orders with a tax-mode snapshot). */
  lineRounded?: boolean;
  customerGstin: string | null;
  customerGstName: string | null;
  legalName: string | null;
  tradeName: string | null;
}

export interface ReceiptGstLine {
  lineTotal: number;
  discountAmount?: number;
  taxRateSnapshot: number;
  hsnSacSnapshot?: string | null;
  gstTreatmentSnapshot?: GstTreatment | null;
}

export interface ReceiptGstView {
  /** "TAX INVOICE" / "BILL OF SUPPLY"; null on a plain bill. */
  title: string | null;
  /** Supplier lines under the restaurant name. */
  supplier: string[];
  /** Buyer and place-of-supply lines. */
  buyer: string[];
  /** Print the HSN/SAC under each line. */
  showHsn: boolean;
  /** Replaces the old 50/50 "CGST (incl.) / SGST (incl.)" rows. */
  taxRows: [string, number][];
  /** Declaration printed at the bottom. */
  note: string | null;
}

const TREATMENT_LABEL: Record<GstTreatment, string> = {
  TAXABLE: 'Taxable',
  EXEMPT: 'Exempt supply',
  NIL_RATED: 'Nil-rated supply',
  NON_GST: 'Non-GST supply',
};

const state = (code: string | null) =>
  code ? `${gstStateName(code) ?? code} (${code})` : null;

/** Null = the branch never set its GST status: print the receipt exactly as before. */
export function receiptGstView(
  gst: ReceiptGst | null | undefined,
  lines: ReceiptGstLine[],
  orderDiscountAmount: number,
): ReceiptGstView | null {
  if (!gst) return null;
  if (gst.invoiceType === 'TAX_INVOICE') {
    const supplyType = gst.supplyType ?? 'INTRA_STATE';
    const b = gstBreakup(
      lines.map((l) => ({
        lineTotal: l.lineTotal,
        discountAmount: l.discountAmount ?? 0,
        taxRatePercent: l.taxRateSnapshot,
        treatment: l.gstTreatmentSnapshot ?? 'TAXABLE',
      })),
      orderDiscountAmount,
      supplyType,
      1,
      gst.lineRounded,
    );
    const taxRows: [string, number][] = [];
    for (const r of b.rows) {
      if (r.treatment !== 'TAXABLE' || r.ratePercent === 0) {
        taxRows.push([`${TREATMENT_LABEL[r.treatment]} value`, r.taxableValue]);
        continue;
      }
      taxRows.push([`Taxable value @ ${r.ratePercent}%`, r.taxableValue]);
      if (supplyType === 'INTER_STATE') {
        taxRows.push([`IGST @ ${r.ratePercent}%`, r.igst]);
      } else {
        taxRows.push([`CGST @ ${r.ratePercent / 2}%`, r.cgst]);
        taxRows.push([`SGST @ ${r.ratePercent / 2}%`, r.sgst]);
      }
    }
    if (b.tax > 0) taxRows.push(['Total GST', b.tax]);
    return {
      title: 'TAX INVOICE',
      supplier: [
        ...(gst.legalName ? [gst.legalName] : []),
        ...(gst.tradeName && gst.tradeName !== gst.legalName
          ? [`Trade name: ${gst.tradeName}`]
          : []),
        ...(gst.supplierGstin ? [`GSTIN: ${gst.supplierGstin}`] : []),
        ...(state(gst.supplierStateCode)
          ? [`State: ${state(gst.supplierStateCode)}`]
          : []),
      ],
      buyer: [
        ...(gst.customerGstName ? [`Buyer: ${gst.customerGstName}`] : []),
        ...(gst.customerGstin ? [`Buyer GSTIN: ${gst.customerGstin}`] : []),
        ...(state(gst.placeOfSupplyStateCode)
          ? [`Place of supply: ${state(gst.placeOfSupplyStateCode)}`]
          : []),
      ],
      showHsn: true,
      taxRows,
      note: 'Tax is not payable on reverse charge.',
    };
  }
  if (gst.invoiceType === 'BILL_OF_SUPPLY') {
    return {
      title: 'BILL OF SUPPLY',
      supplier: [
        ...(gst.legalName ? [gst.legalName] : []),
        ...(gst.supplierGstin ? [`GSTIN: ${gst.supplierGstin}`] : []),
      ],
      buyer: [],
      showHsn: true,
      taxRows: [],
      note: 'Composition taxable person, not eligible to collect tax on supplies.',
    };
  }
  // Never set, or a bill from before GST management that did carry tax: as before.
  if (
    gst.registrationStatus == null ||
    lines.some((l) => l.taxRateSnapshot > 0)
  )
    return null;
  return {
    title: null,
    supplier: [],
    buyer: [],
    showHsn: false,
    taxRows: [],
    note:
      gst.registrationStatus === 'UNREGISTERED'
        ? 'Supplier not registered under GST. No GST charged on this bill.'
        : 'No GST charged on this bill.',
  };
}
