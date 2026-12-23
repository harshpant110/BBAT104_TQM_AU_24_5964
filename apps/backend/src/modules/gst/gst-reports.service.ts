import { Injectable } from '@nestjs/common';
import { round2 } from '../../common/money';
import { BranchTimeService } from '../../common/services/branch-time.service';
import { localDate, zonedRange } from '../../common/time';
import { PrismaService } from '../../prisma/prisma.service';
import { gstBreakup, type GstRateRow } from './gst.calc';

/** How a breakup row is described in the reports. */
export function supplyLabel(
  row: Pick<GstRateRow, 'ratePercent' | 'treatment'>,
  gstInvoice: boolean,
): string {
  if (row.treatment === 'NON_GST') return 'Non-GST supply';
  if (row.treatment === 'EXEMPT') return 'Exempt supply';
  if (row.treatment === 'NIL_RATED') return 'Nil-rated supply';
  if (row.ratePercent === 0)
    return gstInvoice ? 'Taxable at 0%' : 'No GST charged';
  return `GST ${row.ratePercent}%`;
}

/**
 * GST reports from paid bills: each bill's breakup comes from gstBreakup (the
 * same maths as the printed invoice), scaled down by the share refunded in the
 * period. Records, never a filing: nothing here talks to the GST portal.
 */
@Injectable()
export class GstReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly time: BranchTimeService,
  ) {}

  private async bills(branchId: string, from: string, to: string) {
    const tz = await this.time.tzForBranch(branchId);
    const range = zonedRange(from, to, tz);
    const [orders, refunds] = await Promise.all([
      this.prisma.order.findMany({
        where: { branchId, status: 'PAID', billedAt: range },
        select: {
          id: true,
          orderNumber: true,
          type: true,
          billedAt: true,
          totalAmount: true,
          discountAmount: true,
          voidedAt: true,
          taxModeSnapshot: true,
          gstInvoiceType: true,
          gstSupplyType: true,
          placeOfSupplyStateCode: true,
          customerGstin: true,
          customerGstName: true,
          items: {
            select: {
              quantity: true,
              lineTotal: true,
              discountAmount: true,
              taxRateSnapshot: true,
              hsnSacSnapshot: true,
              gstTreatmentSnapshot: true,
            },
          },
        },
        orderBy: { billedAt: 'asc' },
      }),
      this.prisma.refund.groupBy({
        by: ['orderId'],
        where: { createdAt: range, order: { branchId } },
        _sum: { amount: true },
      }),
    ]);
    const refunded = new Map(
      refunds.map((r) => [r.orderId, Number(r._sum.amount ?? 0)]),
    );
    return orders.map((o) => {
      const refundedAmount = refunded.get(o.id) ?? 0;
      const refundRatio = Math.min(
        1,
        refundedAmount / Math.max(Number(o.totalAmount), 0.01),
      );
      const lines = o.items.map((i) => ({
        lineTotal: Number(i.lineTotal),
        discountAmount: Number(i.discountAmount),
        taxRatePercent: Number(i.taxRateSnapshot),
        hsnSac: i.hsnSacSnapshot,
        treatment: i.gstTreatmentSnapshot ?? 'TAXABLE',
      }));
      return {
        order: o,
        refundedAmount: round2(refundedAmount),
        date: localDate(o.billedAt!, tz),
        breakup: gstBreakup(
          lines,
          Number(o.discountAmount),
          o.gstSupplyType ?? 'INTRA_STATE',
          1 - refundRatio,
          o.taxModeSnapshot != null,
        ),
        quantities: o.items.map((i) => ({
          hsn: i.hsnSacSnapshot,
          rate: Number(i.taxRateSnapshot),
          qty: i.quantity,
        })),
      };
    });
  }

  /** Totals for the period, by supply type and rate. */
  async summary(branchId: string, from: string, to: string) {
    const bills = await this.bills(branchId, from, to);
    const rows = new Map<
      string,
      {
        label: string;
        rate: number;
        taxable: number;
        cgst: number;
        sgst: number;
        igst: number;
        tax: number;
        total: number;
        bills: Set<string>;
      }
    >();
    for (const b of bills) {
      for (const r of b.breakup.rows) {
        const label = supplyLabel(r, !!b.order.gstInvoiceType);
        const row = rows.get(label) ?? {
          label,
          rate: r.ratePercent,
          taxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          tax: 0,
          total: 0,
          bills: new Set<string>(),
        };
        row.taxable += r.taxableValue;
        row.cgst += r.cgst;
        row.sgst += r.sgst;
        row.igst += r.igst;
        row.tax += r.tax;
        row.total += r.total;
        row.bills.add(b.order.id);
        rows.set(label, row);
      }
    }
    const list = [...rows.values()]
      .sort((a, b) => b.rate - a.rate || a.label.localeCompare(b.label))
      .map((r) => ({
        label: r.label,
        ratePercent: r.rate,
        bills: r.bills.size,
        taxableValue: round2(r.taxable),
        cgst: round2(r.cgst),
        sgst: round2(r.sgst),
        igst: round2(r.igst),
        tax: round2(r.tax),
        total: round2(r.total),
      }));
    const sum = (
      k: 'taxableValue' | 'cgst' | 'sgst' | 'igst' | 'tax' | 'total',
    ) => round2(list.reduce((a, r) => a + r[k], 0));
    return {
      from,
      to,
      bills: bills.length,
      taxInvoices: bills.filter((b) => b.order.gstInvoiceType === 'TAX_INVOICE')
        .length,
      interStateBills: bills.filter(
        (b) => b.order.gstSupplyType === 'INTER_STATE',
      ).length,
      rows: list,
      totals: {
        taxableValue: sum('taxableValue'),
        cgst: sum('cgst'),
        sgst: sum('sgst'),
        igst: sum('igst'),
        tax: sum('tax'),
        total: sum('total'),
      },
    };
  }

  /** One row per paid bill: the GST register. */
  async register(branchId: string, from: string, to: string) {
    const bills = await this.bills(branchId, from, to);
    return bills.map((b) => {
      // A bill with no GST charged (unregistered, composition, before the effective date) has no taxable value.
      const noGst =
        b.order.gstInvoiceType !== 'TAX_INVOICE' && b.breakup.tax === 0;
      return {
        orderId: b.order.id,
        date: b.date,
        invoiceNumber: b.order.orderNumber,
        document:
          b.order.gstInvoiceType === 'TAX_INVOICE'
            ? 'Tax invoice'
            : b.order.gstInvoiceType === 'BILL_OF_SUPPLY'
              ? 'Bill of supply'
              : 'Bill',
        buyerGstin: b.order.customerGstin,
        placeOfSupply: b.order.placeOfSupplyStateCode,
        supply: noGst
          ? null
          : b.order.gstSupplyType === 'INTER_STATE'
            ? 'Inter-state'
            : 'Intra-state',
        taxableValue: noGst ? 0 : b.breakup.taxableValue,
        cgst: b.breakup.cgst,
        sgst: b.breakup.sgst,
        igst: b.breakup.igst,
        total: b.breakup.total,
        refunded: b.refundedAmount,
        voided: !!b.order.voidedAt,
      };
    });
  }

  /** Taxable value and tax by HSN/SAC code and rate. */
  async hsn(branchId: string, from: string, to: string) {
    const bills = await this.bills(branchId, from, to);
    const rows = new Map<
      string,
      {
        hsn: string;
        rate: number;
        qty: number;
        taxable: number;
        cgst: number;
        sgst: number;
        igst: number;
        tax: number;
        total: number;
      }
    >();
    for (const b of bills) {
      for (const q of b.quantities) {
        const key = `${q.hsn ?? ''}|${q.rate}`;
        const row = rows.get(key) ?? {
          hsn: q.hsn ?? 'Not set',
          rate: q.rate,
          qty: 0,
          taxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          tax: 0,
          total: 0,
        };
        row.qty += q.qty;
        rows.set(key, row);
      }
      for (const r of b.breakup.rows) {
        const key = `${r.hsnSac ?? ''}|${r.ratePercent}`;
        const row = rows.get(key) ?? {
          hsn: r.hsnSac ?? 'Not set',
          rate: r.ratePercent,
          qty: 0,
          taxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          tax: 0,
          total: 0,
        };
        row.taxable += r.taxableValue;
        row.cgst += r.cgst;
        row.sgst += r.sgst;
        row.igst += r.igst;
        row.tax += r.tax;
        row.total += r.total;
        rows.set(key, row);
      }
    }
    return [...rows.values()]
      .sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate)
      .map((r) => ({
        hsnSac: r.hsn,
        ratePercent: r.rate,
        quantity: r.qty,
        taxableValue: round2(r.taxable),
        cgst: round2(r.cgst),
        sgst: round2(r.sgst),
        igst: round2(r.igst),
        tax: round2(r.tax),
        total: round2(r.total),
      }));
  }
}
