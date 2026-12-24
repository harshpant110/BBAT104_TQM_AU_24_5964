import { rupees, Sum } from "../ui";
import { t } from "../words";
import type { Sums } from "./data";

/** The dishes, then every tax by itself, then what it comes to. */
export function SumsTable({ sums, paid = 0, due }: { sums: Sums; paid?: number; due?: number }) {
  const parts: [string, string][] = [[t("Dishes"), rupees(sums.dishes)]];
  if (sums.discount) parts.push([t("Discount"), rupees(-sums.discount)]);
  if (sums.taxable !== null) parts.push([t("Without GST"), rupees(sums.taxable)]);
  for (const tax of sums.taxes) {
    const half = Number(tax.rate) / 2;
    if (tax.igst) parts.push([t("IGST {rate}%", { rate: Number(tax.rate) }), rupees(tax.igst)]);
    else if (tax.cgst || tax.sgst) parts.push([t("CGST {rate}%", { rate: half }), rupees(tax.cgst)], [t("SGST {rate}%", { rate: half }), rupees(tax.sgst)]);
  }
  if (sums.service_charge) parts.push([t("Service charge (voluntary)"), rupees(sums.service_charge)]);
  if (sums.rounding) parts.push([t("Rounding"), rupees(sums.rounding)]);
  if (paid) return (
    <>
      <Sum parts={parts} total={[t("Total"), rupees(sums.total)]} />
      <Sum parts={[[t("Paid"), rupees(paid)], due ? [t("Still to pay"), rupees(due)] : null]} />
    </>
  );
  return <Sum parts={parts} total={[t("Total"), rupees(sums.total)]} />;
}
