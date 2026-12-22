import { existsSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import {
  resolveTaxIdLabel,
  resolveTaxLabel,
  TAX_REGIME_PRESETS,
  type GstTreatment,
  type TaxMode,
  type TaxRegime,
} from '@nodedr-restaurant/types';
import { moneyFormatter, round2 } from '../../common/money';
import { gstBreakup, preTaxAmountOf, splitTax } from '../gst/gst.calc';
import { receiptGstView, type ReceiptGst } from '../gst/gst.receipt';

export interface PdfReceiptOrder {
  orderNumber: string;
  type: string;
  status: string;
  voidedAt?: Date | null;
  createdAt: Date;
  billedAt?: Date | null;
  table: { label: string } | null;
  customer: { name: string; phone: string | null } | null;
  cashierName?: string | null;
  deliveryAddress?: string | null;
  deliveryPincode?: string | null;
  subtotal: number;
  discountAmount: number;
  discountPercent?: number;
  taxAmount: number;
  tipAmount: number;
  deliveryFee?: number;
  serviceChargeAmount?: number;
  loyaltyPointsRedeemed: number;
  loyaltyDiscountAmount: number;
  totalAmount: number;
  gst?: ReceiptGst | null;
  items: {
    nameSnapshot: string;
    quantity: number;
    unitPriceSnapshot: number;
    lineTotal: number;
    taxRateSnapshot: number;
    hsnSacSnapshot?: string | null;
    gstTreatmentSnapshot?: GstTreatment | null;
    discountAmount?: number;
    weightGrams?: number | null;
    weightPricePerKgSnapshot?: number | null;
    modifiers: { nameSnapshot: string; priceAdjSnapshot: number }[];
    comboComponents?: { nameSnapshot: string; quantity: number }[];
  }[];
  payments: {
    method: string;
    amount: number;
    tendered?: number | null;
    changeGiven?: number | null;
    createdAt?: Date;
  }[];
  refunds?: {
    method: string;
    amount: number;
    reason?: string | null;
    createdAt?: Date;
  }[];
}

const FONT_REGULAR_CANDIDATES = [
  '/usr/share/fonts/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/TTF/DejaVuSans.ttf',
];
const FONT_BOLD_CANDIDATES = [
  '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
];

function findFont(candidates: string[]): string | null {
  return candidates.find((p) => existsSync(p)) ?? null;
}

function orderTypeLabel(type: string): string {
  switch (type) {
    case 'DINE_IN':
      return 'Dine-in';
    case 'TAKEAWAY':
      return 'Takeaway';
    case 'DELIVERY':
      return 'Delivery';
    case 'QR_ORDER':
      return 'QR Order';
    case 'KIOSK':
      return 'Kiosk';
    default:
      return type.replaceAll('_', ' ');
  }
}

function paymentStatusLabel(order: PdfReceiptOrder, applied: number): string {
  if (order.voidedAt) return 'VOIDED';
  if (order.status === 'CANCELLED') return 'CANCELLED';
  if (order.status === 'PAID') return 'PAID';
  if (applied > 0 && applied < order.totalAmount) return 'PARTIALLY PAID';
  return 'UNPAID';
}

export function safeBillFilename(orderNumber: string): string {
  const cleaned = orderNumber.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80);
  return `Bill-${cleaned || 'receipt'}.pdf`;
}

/**
 * Generates an A4 PDF bill/receipt directly from stored order, payment, and GST
 * snapshots. Never recalculates historical financial records or mutates data.
 */
export function buildReceiptPdf({
  restaurantName,
  branch,
  currency,
  timeZone,
  locale,
  order,
}: {
  restaurantName: string;
  branch: {
    name: string;
    address: string | null;
    phone: string | null;
    gstNumber: string | null;
    taxRegime: TaxRegime;
    taxMode: TaxMode;
    taxLabel: string | null;
    taxId: string | null;
  };
  currency: string;
  timeZone?: string;
  locale?: string;
  order: PdfReceiptOrder;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 42,
      info: {
        Title: `Bill #${order.orderNumber} — ${restaurantName}`,
        Author: restaurantName,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const regularPath = findFont(FONT_REGULAR_CANDIDATES);
    const boldPath = findFont(FONT_BOLD_CANDIDATES);
    const hasUnicodeFont = !!(regularPath && boldPath);
    if (regularPath && boldPath) {
      doc.registerFont('Body', regularPath);
      doc.registerFont('Bold', boldPath);
    }
    const fontRegular = hasUnicodeFont ? 'Body' : 'Helvetica';
    const fontBold = hasUnicodeFont ? 'Bold' : 'Helvetica-Bold';

    const amounts = moneyFormatter(currency, locale);
    const money = (value: number) => {
      const formatted = amounts.format(Number.isFinite(value) ? value : 0);
      // Built-in Helvetica cannot encode U+20B9 (₹); use ISO code only when DejaVu is unavailable.
      return hasUnicodeFont ? formatted : formatted.replaceAll('₹', 'INR ');
    };
    const dateFmt = (value: Date) =>
      new Date(value).toLocaleString(locale ?? 'en-IN', {
        timeZone,
        dateStyle: 'medium',
        timeStyle: 'short',
      });

    const pageWidth =
      doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const left = doc.page.margins.left;
    const right = left + pageWidth;
    const taxLabel = resolveTaxLabel(branch.taxRegime, branch.taxLabel);
    const taxIdLabel = resolveTaxIdLabel(branch.taxRegime);
    const gstView = receiptGstView(
      order.gst,
      order.items,
      order.discountAmount,
    );
    const isExclusive = branch.taxMode === 'EXCLUSIVE';
    const isGstRegistered = order.gst?.registrationStatus === 'REGISTERED';
    const taxIdValue =
      branch.taxRegime === 'INDIA_GST'
        ? isGstRegistered
          ? (order.gst?.supplierGstin ?? branch.gstNumber ?? branch.taxId)
          : null
        : branch.taxId || null;

    const totalPaid = round2(
      order.payments.reduce((sum, p) => sum + Number(p.amount), 0),
    );
    const totalRefunded = round2(
      (order.refunds ?? []).reduce((sum, r) => sum + Number(r.amount), 0),
    );
    const netApplied = round2(Math.max(0, totalPaid - totalRefunded));
    const statusLabel = paymentStatusLabel(order, netApplied);

    const hr = (y: number) => {
      doc
        .save()
        .strokeColor('#d4d4d8')
        .lineWidth(0.75)
        .moveTo(left, y)
        .lineTo(right, y)
        .stroke()
        .restore();
    };

    const ensureSpace = (heightNeeded: number) => {
      if (doc.y + heightNeeded > doc.page.height - doc.page.margins.bottom) {
        doc.addPage();
      }
    };

    // Header
    doc
      .font(fontBold)
      .fontSize(18)
      .fillColor('#18181b')
      .text(restaurantName, left, doc.y);
    doc.font(fontRegular).fontSize(9.5).fillColor('#52525b');
    if (branch.name) doc.text(branch.name);
    if (branch.address) doc.text(branch.address);
    if (branch.phone) doc.text(`Phone: ${branch.phone}`);
    if (gstView && gstView.supplier.length > 0) {
      for (const line of gstView.supplier) doc.text(line);
    } else if (taxIdValue) {
      doc.text(`${taxIdLabel}: ${taxIdValue}`);
    } else if (
      branch.taxRegime === 'INDIA_GST' &&
      order.gst?.registrationStatus === 'UNREGISTERED'
    ) {
      doc.text('GST Status: Unregistered');
    }

    const heading = order.voidedAt
      ? 'VOIDED BILL'
      : order.status === 'CANCELLED'
        ? 'CANCELLED ORDER'
        : (gstView?.title ??
          (order.status === 'PAID' ? 'TAX RECEIPT / BILL' : 'BILL SUMMARY'));
    doc.moveUp(2.5);
    doc
      .font(fontBold)
      .fontSize(13)
      .fillColor('#18181b')
      .text(heading, left, Math.max(doc.page.margins.top, doc.y), {
        width: pageWidth,
        align: 'right',
      });
    doc
      .font(fontBold)
      .fontSize(9.5)
      .fillColor(
        statusLabel === 'PAID'
          ? '#18845b'
          : statusLabel === 'VOIDED' || statusLabel === 'CANCELLED'
            ? '#dc2626'
            : '#b45309',
      )
      .text(`Status: ${statusLabel}`, { width: pageWidth, align: 'right' });

    doc.moveDown(1.8);
    hr(doc.y);
    doc.moveDown(0.8);

    // Order metadata grid
    const metaTop = doc.y;
    const colMid = left + pageWidth / 2;
    doc
      .font(fontBold)
      .fontSize(8.5)
      .fillColor('#71717a')
      .text('BILL / ORDER DETAILS', left, metaTop);
    doc.font(fontRegular).fontSize(9.5).fillColor('#18181b');
    doc.text(`Order / Bill #: ${order.orderNumber}`, left, doc.y + 3);
    doc.text(`Order Type: ${orderTypeLabel(order.type)}`);
    if (order.table) doc.text(`Table: ${order.table.label}`);
    doc.text(`Bill Date: ${dateFmt(order.billedAt ?? order.createdAt)}`);
    if (order.cashierName) doc.text(`Staff / Cashier: ${order.cashierName}`);
    const leftEnd = doc.y;

    doc
      .font(fontBold)
      .fontSize(8.5)
      .fillColor('#71717a')
      .text('CUSTOMER DETAILS', colMid, metaTop);
    doc.font(fontRegular).fontSize(9.5).fillColor('#18181b');
    doc.text(order.customer?.name ?? 'Walk-in guest', colMid, metaTop + 14);
    if (order.customer?.phone)
      doc.text(`Phone: ${order.customer.phone}`, colMid);
    if (order.deliveryAddress) {
      doc.text(
        `Address: ${order.deliveryAddress}${order.deliveryPincode ? ` - ${order.deliveryPincode}` : ''}`,
        colMid,
        doc.y,
        { width: pageWidth / 2 },
      );
    }
    if (gstView) {
      for (const line of gstView.buyer) doc.text(line, colMid);
    }
    doc.y = Math.max(leftEnd, doc.y) + 12;

    // Items table header
    const colItem = left;
    const colItemW = pageWidth - 220;
    const colQty = colItem + colItemW;
    const colUnit = colQty + 45;
    const colTotal = colUnit + 85;
    const colTotalW = right - colTotal;

    const drawItemHeader = () => {
      const y = doc.y;
      doc.save().rect(left, y, pageWidth, 22).fill('#f4f4f5').restore();
      doc.font(fontBold).fontSize(8.5).fillColor('#3f3f46');
      doc.text('ITEM', colItem + 6, y + 7, { width: colItemW - 8 });
      doc.text('QTY', colQty, y + 7, { width: 42, align: 'right' });
      doc.text('UNIT PRICE', colUnit, y + 7, { width: 80, align: 'right' });
      doc.text('TOTAL', colTotal, y + 7, {
        width: colTotalW - 6,
        align: 'right',
      });
      doc.y = y + 26;
    };

    drawItemHeader();

    const itemPreTaxTotal = (item: PdfReceiptOrder['items'][number]) =>
      isExclusive
        ? preTaxAmountOf(item.lineTotal, Number(item.taxRateSnapshot))
        : item.lineTotal;
    const preTaxSubtotal = isExclusive
      ? round2(
          order.items.reduce((sum, item) => sum + itemPreTaxTotal(item), 0),
        )
      : order.subtotal;

    for (const item of order.items) {
      ensureSpace(34);
      const displayLineTotal = itemPreTaxTotal(item);
      const displayUnitPrice = isExclusive
        ? round2(displayLineTotal / (item.quantity || 1))
        : item.unitPriceSnapshot;

      const rowY = doc.y;
      doc.font(fontBold).fontSize(9.5).fillColor('#18181b');
      doc.text(item.nameSnapshot, colItem + 6, rowY, { width: colItemW - 8 });
      const titleEndY = doc.y;
      const subLines: string[] = [
        ...item.modifiers.map((m) => `+ ${m.nameSnapshot}`),
        ...(item.comboComponents ?? []).map(
          (c) => `${c.quantity}x ${c.nameSnapshot}`,
        ),
      ];
      if (item.weightGrams != null) {
        subLines.push(
          `${item.weightGrams} g @ ${money(item.weightPricePerKgSnapshot ?? 0)}/kg`,
        );
      }
      if (gstView?.showHsn && item.hsnSacSnapshot) {
        subLines.push(
          `HSN/SAC ${item.hsnSacSnapshot}${Number(item.taxRateSnapshot) > 0 ? ` · GST ${item.taxRateSnapshot}%` : ''}`,
        );
      } else if (Number(item.taxRateSnapshot) > 0) {
        subLines.push(`${taxLabel} @ ${item.taxRateSnapshot}%`);
      }
      if (subLines.length > 0) {
        doc.font(fontRegular).fontSize(8).fillColor('#71717a');
        doc.text(subLines.join('\n'), colItem + 12, titleEndY + 1, {
          width: colItemW - 14,
        });
      }
      const nextY = Math.max(doc.y, rowY + 14) + 6;
      doc.font(fontRegular).fontSize(9.5).fillColor('#18181b');
      doc.text(String(item.quantity), colQty, rowY, {
        width: 42,
        align: 'right',
      });
      doc.text(money(displayUnitPrice), colUnit, rowY, {
        width: 80,
        align: 'right',
      });
      doc.text(money(displayLineTotal), colTotal, rowY, {
        width: colTotalW - 6,
        align: 'right',
      });
      hr(nextY - 3);
      doc.y = nextY;
    }

    // Totals summary (reuses exact receipt.html.ts logic without mutating stored totals)
    const totalRows: [string, string][] = [];
    if (isExclusive) {
      const supplyType = order.gst?.supplyType ?? 'INTRA_STATE';
      const breakup =
        order.items.length > 0
          ? gstBreakup(
              order.items.map((i) => ({
                lineTotal: i.lineTotal,
                discountAmount: i.discountAmount ?? 0,
                taxRatePercent: Number(i.taxRateSnapshot),
                treatment: i.gstTreatmentSnapshot ?? 'TAXABLE',
              })),
              order.discountAmount,
              supplyType,
              1,
              order.gst?.lineRounded,
            )
          : null;
      totalRows.push(['Subtotal (pre-tax)', money(preTaxSubtotal)]);
      if (order.discountAmount > 0) {
        const preTaxDiscount =
          breakup && breakup.tax > 0
            ? Math.max(0, round2(preTaxSubtotal - breakup.taxableValue))
            : order.taxAmount > 0
              ? Math.max(
                  0,
                  round2(
                    preTaxSubtotal -
                      (order.subtotal - order.discountAmount - order.taxAmount),
                  ),
                )
              : order.discountAmount;
        totalRows.push([
          order.discountPercent && order.discountPercent > 0
            ? `Discount (${Number(order.discountPercent)}%)`
            : 'Discount',
          `- ${money(preTaxDiscount)}`,
        ]);
      }
      if (breakup && breakup.taxableValue > 0 && order.taxAmount > 0) {
        totalRows.push(['Taxable amount', money(breakup.taxableValue)]);
      }
      if (gstView && gstView.taxRows.length > 0) {
        for (const [label, value] of gstView.taxRows) {
          totalRows.push([label, money(value)]);
        }
      } else if (order.taxAmount > 0) {
        if (TAX_REGIME_PRESETS[branch.taxRegime].splitCgstSgst) {
          const split = splitTax(order.taxAmount, supplyType);
          if (split.igst > 0) totalRows.push(['IGST', money(split.igst)]);
          else {
            totalRows.push(['CGST', money(split.cgst)]);
            totalRows.push(['SGST', money(split.sgst)]);
          }
        } else {
          totalRows.push([taxLabel, money(order.taxAmount)]);
        }
      }
    } else {
      totalRows.push(['Subtotal', money(order.subtotal)]);
      if (order.discountAmount > 0) {
        totalRows.push([
          order.discountPercent && order.discountPercent > 0
            ? `Discount (${Number(order.discountPercent)}%)`
            : 'Discount',
          `- ${money(order.discountAmount)}`,
        ]);
      }
      if (gstView && gstView.taxRows.length > 0) {
        for (const [label, value] of gstView.taxRows) {
          totalRows.push([label, money(value)]);
        }
      } else if (order.taxAmount > 0) {
        if (TAX_REGIME_PRESETS[branch.taxRegime].splitCgstSgst) {
          const half =
            Math.round((order.taxAmount / 2 + Number.EPSILON) * 100) / 100;
          totalRows.push(['CGST (incl.)', money(half)]);
          totalRows.push(['SGST (incl.)', money(order.taxAmount - half)]);
        } else {
          totalRows.push([`${taxLabel} (incl.)`, money(order.taxAmount)]);
        }
      }
    }
    if (order.loyaltyDiscountAmount > 0) {
      totalRows.push([
        `Loyalty (${order.loyaltyPointsRedeemed} pts)`,
        `- ${money(order.loyaltyDiscountAmount)}`,
      ]);
    }
    if (order.serviceChargeAmount && order.serviceChargeAmount > 0) {
      totalRows.push(['Service charge', money(order.serviceChargeAmount)]);
    }
    if (order.deliveryFee && order.deliveryFee > 0) {
      totalRows.push(['Delivery fee', money(order.deliveryFee)]);
    }
    if (order.tipAmount > 0) {
      totalRows.push(['Tip', money(order.tipAmount)]);
    }

    ensureSpace(totalRows.length * 16 + 44);
    doc.moveDown(0.5);
    const sumLabelX = right - 240;
    const sumValX = right - 105;
    for (const [label, value] of totalRows) {
      const y = doc.y;
      doc.font(fontRegular).fontSize(9.5).fillColor('#52525b');
      doc.text(label, sumLabelX, y, { width: 132, align: 'right' });
      doc
        .fillColor('#18181b')
        .text(value, sumValX, y, { width: 105, align: 'right' });
      doc.y = y + 16;
    }

    hr(doc.y + 2);
    doc.y += 8;
    const grandY = doc.y;
    doc.font(fontBold).fontSize(12).fillColor('#18181b');
    doc.text('Final Total', sumLabelX, grandY, { width: 132, align: 'right' });
    doc.text(money(order.totalAmount), sumValX, grandY, {
      width: 105,
      align: 'right',
    });
    doc.y = grandY + 24;

    // Payments section (shows tendered vs applied vs change returned explicitly)
    if (order.payments.length > 0) {
      ensureSpace(40 + order.payments.length * 20);
      doc
        .font(fontBold)
        .fontSize(8.5)
        .fillColor('#71717a')
        .text('PAYMENT DETAILS', left, doc.y);
      doc.moveDown(0.4);
      const pHeaderY = doc.y;
      doc.save().rect(left, pHeaderY, pageWidth, 20).fill('#f4f4f5').restore();
      doc.font(fontBold).fontSize(8).fillColor('#3f3f46');
      doc.text('METHOD', left + 6, pHeaderY + 6, { width: 100 });
      doc.text('DATE / TIME', left + 110, pHeaderY + 6, { width: 140 });
      doc.text('RECEIVED', right - 245, pHeaderY + 6, {
        width: 80,
        align: 'right',
      });
      doc.text('APPLIED', right - 165, pHeaderY + 6, {
        width: 80,
        align: 'right',
      });
      doc.text('CHANGE', right - 85, pHeaderY + 6, {
        width: 79,
        align: 'right',
      });
      doc.y = pHeaderY + 24;

      for (const p of order.payments) {
        ensureSpace(22);
        const y = doc.y;
        const tendered =
          p.tendered != null && Number(p.tendered) > 0
            ? Number(p.tendered)
            : Number(p.amount);
        const change =
          p.method === 'CASH' &&
          p.changeGiven != null &&
          Number(p.changeGiven) > 0
            ? Number(p.changeGiven)
            : 0;
        doc.font(fontRegular).fontSize(9).fillColor('#18181b');
        doc.text(p.method, left + 6, y, { width: 100 });
        doc.text(p.createdAt ? dateFmt(p.createdAt) : '—', left + 110, y, {
          width: 140,
        });
        doc.text(money(tendered), right - 245, y, {
          width: 80,
          align: 'right',
        });
        doc.text(money(Number(p.amount)), right - 165, y, {
          width: 80,
          align: 'right',
        });
        doc.text(change > 0 ? money(change) : '—', right - 85, y, {
          width: 79,
          align: 'right',
        });
        doc.y = y + 18;
      }
      hr(doc.y);
      doc.moveDown(0.6);
    }

    // Refunds section
    if (order.refunds && order.refunds.length > 0) {
      ensureSpace(36 + order.refunds.length * 16);
      doc
        .font(fontBold)
        .fontSize(8.5)
        .fillColor('#71717a')
        .text('REFUNDS', left, doc.y);
      doc.moveDown(0.3);
      for (const r of order.refunds) {
        const y = doc.y;
        doc.font(fontRegular).fontSize(9).fillColor('#dc2626');
        doc.text(
          `${r.method}${r.reason ? ` — ${r.reason}` : ''}${r.createdAt ? ` (${dateFmt(r.createdAt)})` : ''}`,
          left + 6,
          y,
          { width: pageWidth - 110 },
        );
        doc.text(`- ${money(Number(r.amount))}`, right - 105, y, {
          width: 99,
          align: 'right',
        });
        doc.y = Math.max(doc.y, y + 16);
      }
      doc.moveDown(0.6);
    }

    if (gstView?.note) {
      doc
        .font(fontRegular)
        .fontSize(8.5)
        .fillColor('#52525b')
        .text(gstView.note, left);
      doc.moveDown(0.5);
    }

    doc.moveDown(1);
    doc
      .font(fontRegular)
      .fontSize(8)
      .fillColor('#71717a')
      .text(
        `Thank you for dining with ${restaurantName}. Generated ${dateFmt(new Date())}.`,
        left,
        doc.y,
        { width: pageWidth, align: 'center' },
      );

    doc.end();
  });
}
