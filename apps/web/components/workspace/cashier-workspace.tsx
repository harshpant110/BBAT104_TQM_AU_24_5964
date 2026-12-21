"use client";

import Link from "next/link";
import { useState } from "react";
import { ReceiptText, ShoppingCart, Users } from "lucide-react";
import { PayDueDialog } from "@/components/customers/pay-due-dialog";
import { TillSummaryCard } from "@/components/orders/till-summary-card";
import { Button } from "@/components/ui/button";
import { useDues } from "@/hooks/use-dues";
import { useOpenOrders, type OpenOrder } from "@/hooks/use-orders";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { ApprovalLimitsPanel, BillRequestsPanel, MyShiftPanel, OrderTypeBadge, Panel, Stat, StatGrid, WorkspaceHeader, tableLabel, useAgo } from "./shared";
import { TillShiftPanel } from "./till-shift-panels";
import type { WorkspaceContext } from "./types";

/** Money received on an open bill, net of refunds given while it was open. */
export function receivedOn(o: Pick<OpenOrder, "payments" | "refunds">): number {
  const paid = (o.payments ?? []).reduce((s, p) => s + Number(p.amount), 0);
  const back = (o.refunds ?? []).reduce((s, r) => s + Number(r.amount), 0);
  return Math.round((paid - back) * 100) / 100;
}

/**
 * C3 Cashier: POS and checkout, the waiters' bill handoff queue, unpaid and
 * part-paid bills, today's collection, cash and payment-method summary,
 * outstanding customer balances and the refund and discount limits. No
 * Owner or Manager reports (the API refuses them); the till summary stays.
 */
export function CashierWorkspace({ branchId, can, meId }: WorkspaceContext) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const ago = useAgo();
  const open = useOpenOrders(branchId);
  const dues = useDues(can("customers.manage") ? branchId : null, { status: "OUTSTANDING", customerId: "", from: "", to: "" }, { staleTimeMs: 30_000 });
  const [settling, setSettling] = useState<string | null>(null);

  const bills = (open.data ?? []).filter((o) => o.status === "OPEN");
  const partPaid = bills.filter((o) => receivedOn(o) > 0);
  const unpaid = bills.filter((o) => receivedOn(o) <= 0);
  const owed = bills.reduce((s, o) => s + Math.max(0, Number(o.totalAmount) - receivedOn(o)), 0);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <WorkspaceHeader title={t("Cashier workspace")} subtitle={t("Bills to settle, payments taken today and balances still owed")} />
        {can("orders.create") && (
          <Button nativeButton={false} render={<Link href="/pos" />}>
            <ShoppingCart className="h-4 w-4" aria-hidden />
            {t("Open the POS")}
          </Button>
        )}
      </div>

      <TillSummaryCard branchId={branchId} />

      <div className="grid gap-5 lg:grid-cols-2">
        <BillRequestsPanel branchId={branchId} meId={meId} />

        <Panel
          title={t("Open bills")}
          icon={ReceiptText}
          href="/orders?tab=active"
          linkLabel={t("All orders")}
          query={open}
          what={t("open bills")}
          isEmpty={bills.length === 0}
          empty={t("No open bills.")}
        >
          <StatGrid>
            <Stat label={t("Unpaid")} value={fmt.number(unpaid.length)} />
            <Stat label={t("Part-paid")} value={fmt.number(partPaid.length)} tone={partPaid.length > 0 ? "warning" : undefined} />
            <Stat label={t("Still to collect")} value={fmt.currency(owed)} />
          </StatGrid>
          <ul className="flex flex-col divide-y divide-border/60 text-sm">
            {[...partPaid, ...unpaid].slice(0, 10).map((o) => {
              const received = receivedOn(o);
              const due = Math.max(0, Number(o.totalAmount) - received);
              return (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-2" data-testid="open-bill">
                  <span className="flex min-w-0 flex-col">
                    <span className="flex items-center gap-2 font-medium text-foreground">
                      #{o.orderNumber}
                      <OrderTypeBadge type={o.type} />
                      <span className="truncate font-normal text-muted-foreground">{tableLabel(t, o.table, o.guestName ?? o.customer?.name ?? "")}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {received > 0 ? t("{received} of {total} received", { received: fmt.currency(received), total: fmt.currency(o.totalAmount) }) : ago(o.createdAt)}
                    </span>
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="font-semibold tabular-nums text-foreground">{fmt.currency(due)}</span>
                    {can("payments.collect") && (
                      <Button size="sm" variant="outline" onClick={() => setSettling(o.id)}>
                        {t("Take payment")}
                      </Button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </Panel>

        {can("customers.manage") && (
          <Panel
            title={t("Customer balances owed")}
            icon={Users}
            href="/customers/dues"
            linkLabel={t("Dues")}
            query={dues}
            what={t("customer balances")}
            isEmpty={(dues.data?.customers.length ?? 0) === 0}
            empty={t("No customer owes money right now.")}
          >
            {dues.data && (
              <>
                <p className="text-sm text-foreground">
                  {t("{amount} owed by {count} customers", { amount: fmt.currency(dues.data.totalOutstanding), count: dues.data.customers.length })}
                </p>
                <ul className="flex flex-col divide-y divide-border/60 text-sm">
                  {dues.data.customers.slice(0, 6).map((c) => (
                    <li key={c.customerId} className="flex items-center justify-between gap-3 py-2">
                      <span className="truncate text-foreground">{c.name ?? c.phone ?? t("Customer")}</span>
                      <span className="shrink-0 tabular-nums text-foreground">{fmt.currency(c.owed)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Panel>
        )}

        <ApprovalLimitsPanel canEdit={false} />
        <MyShiftPanel />
      </div>

      {can("payments.collect") && <TillShiftPanel branchId={branchId} />}

      <PayDueDialog branchId={branchId} orderId={settling} open={!!settling} onOpenChange={(o) => !o && setSettling(null)} />
    </div>
  );
}
