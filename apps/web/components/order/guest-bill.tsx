"use client";

import type { GuestBill, GuestTaxInfo } from "@nodedr-restaurant/types";
import { useI18n, type Translate } from "@/lib/i18n/context";

/** The words beside a menu: tax inside the prices, tax still to come, or (where none is charged) nothing. */
export function guestPriceNote(t: Translate, info: Pick<GuestTaxInfo, "pricesBeforeTax" | "collectsGst" | "taxLabel"> | undefined): string | null {
  if (!info || (info.pricesBeforeTax && !info.collectsGst)) return null;
  return t(info.pricesBeforeTax ? "kiosk.review.taxAdded" : "kiosk.review.taxIncluded", { tax: info.taxLabel });
}

/** Every line of a bill, exactly as the server (or its shared preview) worked it out: nothing is added up here. */
export function GuestBillSummary({
  bill,
  money,
  items = false,
  totalLabel,
  noTaxNote = false,
  className,
  children,
}: {
  bill: GuestBill;
  money: (n: number) => string;
  /** List the dishes with quantity and unit price above the totals. */
  items?: boolean;
  totalLabel?: string;
  /** Say that no GST is charged, where the restaurant does not collect it. */
  noTaxNote?: boolean;
  className?: string;
  /** Extra rows under the total. */
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  const percent = (n: number) => `${Number(n.toFixed(3))}%`;
  const rows: { label: string; value: number; testId?: string }[] = [
    { label: bill.pricesBeforeTax && bill.taxes.length > 0 ? t("Subtotal before tax") : t("order.bill.subtotal"), value: bill.subtotal, testId: "bill-subtotal" },
    { label: t("order.bill.discount"), value: -bill.discount },
    ...(bill.pricesBeforeTax ? bill.taxes.map((x) => ({ label: `${x.label} (${percent(x.ratePercent)})`, value: x.amount, testId: `bill-${x.label}` })) : []),
    { label: t("order.serviceCharge"), value: bill.serviceCharge },
    { label: t("Delivery fee"), value: bill.deliveryFee },
    { label: t("Tip"), value: bill.tip },
    { label: t("Loyalty discount"), value: -bill.loyaltyDiscount },
  ];
  return (
    <div className={className}>
      {items && (
        <ul className="mb-3 flex flex-col gap-2 border-b border-border pb-3">
          {bill.lines.map((l, n) => (
            <li key={n} className="flex justify-between gap-3" data-testid="bill-line">
              <span className="min-w-0">
                <span className="[overflow-wrap:anywhere]">{l.name}</span>
                <span className="block text-sm tabular-nums text-muted-foreground">{l.quantity} × {money(l.unitPrice)}</span>
              </span>
              <span className="shrink-0 tabular-nums">{money(l.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      <dl className="flex flex-col gap-1">
        {rows.filter((r, n) => n === 0 || r.value !== 0).map((r) => (
          <div key={r.label} className="flex justify-between gap-3 text-muted-foreground" data-testid={r.testId}>
            <dt>{r.label}</dt>
            <dd className="tabular-nums">{money(r.value)}</dd>
          </div>
        ))}
        <div className="mt-1 flex justify-between gap-3 border-t border-border pt-2 text-lg font-semibold text-foreground">
          <dt>{totalLabel ?? t("order.bill.total")}</dt>
          <dd className="tabular-nums" data-testid="bill-total">{money(bill.total)}</dd>
        </div>
        {!bill.pricesBeforeTax && bill.taxes.map((x) => (
          <div key={`${x.label}${x.ratePercent}`} className="flex justify-between gap-3 text-sm text-muted-foreground">
            <dt>{t("kiosk.review.taxIncluded", { tax: `${x.label} ${percent(x.ratePercent)}` })}</dt>
            <dd className="tabular-nums">{money(x.amount)}</dd>
          </div>
        ))}
        {children}
      </dl>
      {noTaxNote && <p className="mt-2 text-xs text-muted-foreground">{t("No GST charged on this order")}</p>}
    </div>
  );
}
