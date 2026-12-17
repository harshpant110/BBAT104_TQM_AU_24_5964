"use client";

import { Wallet } from "lucide-react";
import { useState } from "react";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { Card } from "@/components/ui/card";
import { useTillSummary } from "@/hooks/use-orders";

/**
 * The cashier's day at the till (RestroFlow phase 4): what was collected and
 * how, tax on the bills settled, refunds and bills still part-paid. Billing
 * and tax-collection information only; business reports stay with the
 * Manager and Owner.
 */
export function TillSummaryCard({ branchId }: { branchId: string | null }) {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { data } = useTillSummary(branchId, undefined, true);
  if (!data) return null;
  return (
    <Card className="flex flex-col gap-3 p-4">
      <button
        type="button"
        className="flex items-center justify-between gap-3 text-left"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Wallet className="h-4 w-4 text-muted-foreground" aria-hidden />
          {t("Today at the till")}
        </span>
        <span className="text-sm tabular-nums text-foreground">
          {t("Collected {amount}", { amount: fmt.currency(data.collected) })}
          <span aria-hidden className="ml-2 text-muted-foreground">{open ? "▾" : "▸"}</span>
        </span>
      </button>
      {open && (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-3">
          <Item label={t("Collected by you")} value={fmt.currency(data.collectedByYou)} />
          <Item label={t("Bills settled")} value={String(data.billsSettled)} />
          <Item label={t("Tax on settled bills")} value={fmt.currency(data.taxCollected)} />
          <Item label={t("Refunds")} value={`${data.refunds.count} · ${fmt.currency(data.refunds.amount)}`} />
          <Item label={t("Net collected")} value={fmt.currency(data.netCollected)} />
          <Item label={t("Part-paid bills")} value={`${data.partPaid.count} · ${fmt.currency(data.partPaid.balanceDue)} ${t("due")}`} />
          {data.byMethod.map((m) => (
            <Item key={m.method} label={fmt.code(m.method)} value={`${m.count} · ${fmt.currency(m.amount)}`} />
          ))}
        </dl>
      )}
    </Card>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border/60 py-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums text-foreground">{value}</dd>
    </div>
  );
}
