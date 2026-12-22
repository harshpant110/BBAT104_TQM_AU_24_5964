// Builds the customer's order ticket as a self-contained HTML document laid
// out for 80 mm thermal paper (@page size 80mm auto, zero margin, 72 mm
// printable column). Pure string building so it is unit-testable; printing
// itself (iframe + window.print) lives in kiosk-print.tsx. This is a plain
// browser/print-dialog path: nothing here talks to a printer directly.

import type { GuestBill } from "@nodedr-restaurant/types";
import { formatCurrency } from "./format.ts";

export interface TicketData {
  restaurantName: string;
  orderNumber: string;
  createdAt: string;
  serviceLabel: string;
  bill: GuestBill;
  locale: string;
  timeZone?: string;
  currency: string;
  /** Pre-rendered <svg> for the order QR (optional). */
  qrSvg?: string;
  labels: {
    order: string;
    subtotal: string;
    discount: string;
    serviceCharge: string;
    total: string;
    taxIncluded: string;
    notPaid: string;
    payAtCounter: string;
  };
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildTicketHtml(t: TicketData): string {
  const money = (value: number) => formatCurrency(value, t.currency, t.locale);
  const date = new Intl.DateTimeFormat(t.locale, { dateStyle: "short", timeStyle: "short", timeZone: t.timeZone }).format(
    new Date(t.createdAt),
  );
  const rows = t.bill.lines
    .map(
      (i) =>
        `<tr><td class="q">${i.quantity}×</td><td>${escapeHtml(i.name)}</td><td class="r">${escapeHtml(money(i.amount))}</td></tr>`,
    )
    .join("");
  const small = (label: string, value: number) =>
    `<div class="row small"><span>${escapeHtml(label)}</span><span>${escapeHtml(money(value))}</span></div>`;
  const taxes = t.bill.taxes
    .map((x) => small(`${t.bill.pricesBeforeTax ? "" : `${t.labels.taxIncluded} `}${x.label} ${Number(x.ratePercent.toFixed(3))}%`, x.amount))
    .join("");
  const totals = [
    t.bill.pricesBeforeTax && t.bill.taxes.length > 0 ? small(t.labels.subtotal, t.bill.subtotal) : "",
    t.bill.discount > 0 ? small(t.labels.discount, -t.bill.discount) : "",
    taxes,
    t.bill.serviceCharge > 0 ? small(t.labels.serviceCharge, t.bill.serviceCharge) : "",
  ].join("");
  return `<!doctype html><html lang="${escapeHtml(t.locale.slice(0, 2))}"><head><meta charset="utf-8">
<title>${escapeHtml(t.labels.order)} ${escapeHtml(t.orderNumber)}</title>
<style>
  @page { size: 80mm auto; margin: 0; }
  * { box-sizing: border-box; }
  html, body { width: 80mm; margin: 0; padding: 0; background: #fff; color: #000; }
  body { padding: 4mm; font: 13px/1.35 -apple-system, Roboto, Arial, sans-serif; }
  h1 { font-size: 16px; margin: 0 0 2px; text-align: center; }
  .c { text-align: center; }
  .num { font-size: 30px; font-weight: 700; text-align: center; letter-spacing: 1px; margin: 6px 0; }
  .small { font-size: 11px; color: #333; }
  hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 1px 0; vertical-align: top; }
  td.q { width: 9mm; white-space: nowrap; }
  td.r { text-align: right; white-space: nowrap; padding-left: 4px; }
  .row { display: flex; justify-content: space-between; }
  .total { font-size: 16px; font-weight: 700; }
  .qr { text-align: center; margin-top: 6px; }
  .qr svg { width: 34mm; height: 34mm; }
  .warn { text-align: center; font-weight: 700; margin-top: 6px; }
</style></head><body>
<h1>${escapeHtml(t.restaurantName)}</h1>
<div class="c small">${escapeHtml(date)} · ${escapeHtml(t.serviceLabel)}</div>
<div class="num">${escapeHtml(t.labels.order)} ${escapeHtml(t.orderNumber)}</div>
<hr>
<table>${rows}</table>
<hr>
${totals}
<div class="row total"><span>${escapeHtml(t.labels.total)}</span><span>${escapeHtml(money(t.bill.total))}</span></div>
<hr>
<div class="warn">${escapeHtml(t.labels.notPaid)}</div>
<div class="c small">${escapeHtml(t.labels.payAtCounter)}</div>
${t.qrSvg ? `<div class="qr">${t.qrSvg}</div>` : ""}
</body></html>`;
}
