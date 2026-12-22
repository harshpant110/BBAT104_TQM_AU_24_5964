import assert from "node:assert/strict";
import { guestBasketBill } from "@nodedr-restaurant/types";
import { test } from "node:test";
import { buildTicketHtml, escapeHtml, type TicketData } from "./kiosk-ticket.ts";

const bill = guestBasketBill([{ name: 'Café "solo"', quantity: 2, rawUnitPrice: 1.75, taxRatePercent: 10 }], { taxMode: "INCLUSIVE", taxLabel: "IVA", splitGst: false, pricesBeforeTax: false });
const base: TicketData = {
  restaurantName: "Bar <Demo> & Co",
  orderNumber: "20261017-0007",
  createdAt: "2026-10-17T10:30:00Z",
  serviceLabel: "Para llevar",
  bill,
  locale: "es-ES",
  currency: "EUR",
  labels: {
    order: "Pedido",
    subtotal: "Subtotal",
    discount: "Descuento",
    serviceCharge: "Servicio",
    total: "Total",
    taxIncluded: "Incluye",
    notPaid: "NO PAGADO",
    payAtCounter: "Pague en caja",
  },
};

test("escapes HTML in restaurant and item names", () => {
  const html = buildTicketHtml(base);
  assert.ok(html.includes("Bar &lt;Demo&gt; &amp; Co"));
  assert.ok(html.includes("Café &quot;solo&quot;"));
  assert.ok(!html.includes("<Demo>"));
  assert.equal(escapeHtml("<script>"), "&lt;script&gt;");
});

test("is laid out for 80 mm paper and formats money for the locale/currency", () => {
  const html = buildTicketHtml(base);
  assert.ok(html.includes("size: 80mm auto"));
  assert.ok(html.includes("width: 80mm"));
  assert.match(html, /3,50\s€/);
  assert.ok(html.includes("Incluye IVA"));
});

test("uses the configured restaurant time zone for the ticket", () => {
  assert.ok(buildTicketHtml({ ...base, timeZone: "Asia/Tokyo" }).includes("19:30"));
  assert.ok(buildTicketHtml({ ...base, timeZone: "America/Sao_Paulo" }).includes("7:30"));
});

test("preserves the recorded amount on tickets in zero-minor-unit currencies", () => {
  const html = buildTicketHtml({ ...base, currency: "JPY", locale: "en", bill: { ...bill, total: 6.25 } });
  assert.ok(html.includes("¥6.25"));
});

test("never claims the order is paid and omits a zero tax row", () => {
  const html = buildTicketHtml({ ...base, bill: { ...bill, taxes: [], tax: 0 } });
  assert.ok(html.includes("NO PAGADO"));
  assert.ok(!html.includes("Incluye IVA"));
});

test("an Indian ticket lists prices before tax, then CGST and SGST, then the total", () => {
  const gst = guestBasketBill([{ name: "Naan", quantity: 2, rawUnitPrice: 60, taxRatePercent: 5 }], { taxMode: "EXCLUSIVE", taxLabel: "GST", splitGst: true, pricesBeforeTax: true });
  const html = buildTicketHtml({ ...base, bill: gst, currency: "INR", locale: "en-IN" });
  for (const part of ["₹120.00", "Subtotal", "CGST 2.5%", "SGST 2.5%", "₹3.00", "₹126.00"]) assert.ok(html.includes(part), part);
});
