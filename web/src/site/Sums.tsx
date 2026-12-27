import type { ReactNode } from "react";
import { rupees } from "../ui";
import { t } from "../words";
import type { GuestLine, Sums } from "./data";

export type Listed = { name: string; quantity: number; amount: number };
export const listed = (lines: GuestLine[]): Listed[] =>
  lines.filter((line) => line.status !== "cancelled").map((line) => ({ ...line, name: [line.name, ...line.options.map((option) => option.name)].join(", ") }));

/** A bill the way the server worked it out: the dishes if they are given, every tax by itself, and what it comes to. */
export function Bill({
  sums,
  lines,
  label = t("Total"),
  untaxed,
  className = "",
  children,
}: {
  sums: Sums;
  lines?: Listed[];
  label?: string;
  untaxed?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const inside = sums.taxable !== null;
  const taxes = sums.taxes.flatMap(({ rate, ...parts }) =>
    (["cgst", "sgst", "igst"] as const).flatMap((kind) =>
      parts[kind] ? [{ name: kind.toUpperCase(), rate: `${kind === "igst" ? Number(rate) : Number(rate) / 2}%`, amount: parts[kind] }] : [],
    ),
  );
  const row = "flex justify-between gap-3";
  const rows: [string, number][] = [
    [t("Discount"), -sums.discount],
    ...(inside ? [] : taxes.map((tax): [string, number] => [`${tax.name} (${tax.rate})`, tax.amount])),
    [t("Service charge"), sums.service_charge],
    [t("Rounding"), sums.rounding],
  ];
  return (
    <div className={className}>
      {lines && (
        <ul className="mb-3 grid gap-2 border-b border-border pb-3">
          {lines.map((line, n) => (
            <li key={n} className={row}>
              <span className="min-w-0 wrap-anywhere">
                <bdi>{line.name}</bdi>
                <span className="block text-sm text-muted-foreground tabular-nums">
                  {line.quantity} × {rupees(line.amount / line.quantity)}
                </span>
              </span>
              <span className="shrink-0 tabular-nums">{rupees(line.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      <dl className="grid gap-1 text-muted-foreground tabular-nums">
        <div className={row}>
          <dt>{!inside && taxes.length ? t("Subtotal before tax") : t("Subtotal")}</dt>
          <dd>{rupees(sums.dishes)}</dd>
        </div>
        {rows.map(
          ([name, amount]) =>
            amount !== 0 && (
              <div key={name} className={row}>
                <dt>{name}</dt>
                <dd>{rupees(amount)}</dd>
              </div>
            ),
        )}
        <div className={`mt-1 border-t border-border pt-2 text-lg font-semibold text-foreground ${row}`}>
          <dt>{label}</dt>
          <dd data-total>{rupees(sums.total)}</dd>
        </div>
        {inside &&
          taxes.map((tax) => (
            <div key={tax.name + tax.rate} className={`text-sm ${row}`}>
              <dt>{t("Prices include {tax}", { tax: `${tax.name} ${tax.rate}` })}</dt>
              <dd>{rupees(tax.amount)}</dd>
            </div>
          ))}
        {children}
      </dl>
      {untaxed && <p className="mt-2 text-xs text-muted-foreground">{t("No GST charged on this order")}</p>}
    </div>
  );
}
