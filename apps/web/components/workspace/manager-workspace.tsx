"use client";

import Link from "next/link";
import { CalendarClock, ChefHat, ClipboardList, LayoutGrid, Package, RotateCcw, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useDashboardSummary } from "@/hooks/use-dashboard";
import { useKdsTickets } from "@/hooks/use-kds";
import { useLowStockIngredients } from "@/hooks/use-inventory";
import { useTableBoard } from "@/hooks/use-nfc";
import { useManagedOrders } from "@/hooks/use-orders";
import { useReservations } from "@/hooks/use-reservations";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { useDayReport } from "@/hooks/use-workspace";
import { useI18n } from "@/lib/i18n/context";
import {
  ApprovalLimitsPanel,
  BillRequestsPanel,
  OrderTypeBadge,
  Panel,
  Stat,
  StatGrid,
  StaffOnShiftPanel,
  WorkspaceHeader,
  minutesSince,
  tableLabel,
  useAgo,
} from "./shared";
import { ApprovalRequestsPanel } from "./approval-requests-panel";
import { TableAssignmentsPanel } from "./table-assignments-panel";
import { ShiftApprovalsPanel, TillShiftPanel } from "./till-shift-panels";
import type { WorkspaceContext } from "./types";

/** Same threshold as the kitchen display's "late" ticket. */
export const LATE_TICKET_MINUTES = 15;

/**
 * C2 Manager: operations overview, orders, kitchen, tables, reservations,
 * menu, inventory, staff, approvals and operational sales. No P&L, ledger or
 * full GST (the API refuses them), and the approval limits are read only.
 */
export function ManagerWorkspace({ branchId, can, meId, today }: WorkspaceContext) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const ago = useAgo();
  const summary = useDashboardSummary(can("dashboard.sales.view") ? branchId : null);
  const pending = useManagedOrders(can("orders.create") ? branchId : null, "pending");
  const active = useManagedOrders(can("orders.create") ? branchId : null, "active");
  const tickets = useKdsTickets(branchId, "", can("kds.manage"));
  const board = useTableBoard(can("tables.view") ? branchId : null);
  const reservations = useReservations(can("reservations.manage") ? branchId : null, today);
  const lowStock = useLowStockIngredients(can("inventory.manage") ? branchId : null);
  const refunds = useDayReport("refunds", branchId, today, can("reports.access"));

  const s = summary.data;
  const live = (tickets.data ?? []).filter((k) => k.status !== "SERVED");
  const late = live.filter((k) => k.status !== "READY" && minutesSince(k.createdAt) >= LATE_TICKET_MINUTES);
  const upcoming = (reservations.data ?? []).filter((r) => ["PENDING", "CONFIRMED"].includes(String(r.status)));
  const activeOrders = active.data ?? [];

  return (
    <div className="flex flex-col gap-5">
      <WorkspaceHeader
        title={t("Manager workspace")}
        subtitle={t("Today's service: orders, kitchen, tables, stock, staff and approvals")}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Link href="/team" className="rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium text-foreground transition hover:border-primary/50 hover:bg-secondary/40">{t("Team & staff directory")}</Link>
        <Link href="/inventory" className="rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium text-foreground transition hover:border-primary/50 hover:bg-secondary/40">{t("Inventory")}</Link>
        <Link href="/recipes" className="rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium text-foreground transition hover:border-primary/50 hover:bg-secondary/40">{t("Dish recipes")}</Link>
        <Link href="/reports" className="rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium text-foreground transition hover:border-primary/50 hover:bg-secondary/40">{t("Reports")}</Link>
      </div>

      {can("dashboard.sales.view") && (
        <Panel title={t("Today's operations")} icon={TrendingUp} href="/reports" linkLabel={t("Operational reports")} query={summary} what={t("today's figures")}>
          {s && (
            <StatGrid>
              <Stat label={t("Revenue today")} value={fmt.currency(s.todayRevenue)} />
              <Stat label={t("Orders today")} value={fmt.number(s.todayOrders)} />
              <Stat label={t("Waiting for acceptance")} value={fmt.number(pending.data?.length ?? 0)} tone={(pending.data?.length ?? 0) > 0 ? "warning" : undefined} href="/orders?tab=pending" />
              <Stat label={t("Part-paid bills")} value={fmt.number(s.pendingPayments.count)} hint={fmt.currency(s.pendingPayments.balance)} />
            </StatGrid>
          )}
        </Panel>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {(can("discounts.unlimited") || can("orders.cancel.approve")) && <ApprovalRequestsPanel branchId={branchId} meId={meId} />}
        {can("accounting.manage") && <ShiftApprovalsPanel branchId={branchId} meId={meId} />}
        {can("payments.collect") && <BillRequestsPanel branchId={branchId} meId={meId} />}

        {can("orders.create") && (
          <Panel
            title={t("Active orders")}
            icon={ClipboardList}
            href="/orders?tab=active"
            query={active}
            what={t("orders")}
            isEmpty={activeOrders.length === 0}
            empty={t("No orders in progress.")}
            action={activeOrders.length > 0 ? <Badge variant="secondary">{activeOrders.length}</Badge> : undefined}
          >
            <ul className="flex flex-col divide-y divide-border/60 text-sm">
              {activeOrders.slice(0, 8).map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2">
                    <span className="font-medium text-foreground">#{o.orderNumber}</span>
                    <OrderTypeBadge type={o.type} />
                    <span className="truncate text-muted-foreground">{tableLabel(t, o.table, o.customer?.name ?? "")}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{ago(o.createdAt)}</span>
                </li>
              ))}
            </ul>
          </Panel>
        )}

        {can("kds.manage") && (
          <Panel title={t("Kitchen")} icon={ChefHat} href="/kds" linkLabel={t("Kitchen display")} query={tickets} what={t("kitchen tickets")}>
            <StatGrid>
              <Stat label={t("New")} value={fmt.number(live.filter((k) => k.status === "NEW" || k.status === "HELD").length)} />
              <Stat label={t("Preparing")} value={fmt.number(live.filter((k) => k.status === "ACCEPTED" || k.status === "PREPARING").length)} />
              <Stat label={t("Ready to serve")} value={fmt.number(live.filter((k) => k.status === "READY").length)} tone="success" />
              <Stat label={t("Delayed")} value={fmt.number(late.length)} hint={t("waiting {minutes}+ min", { minutes: LATE_TICKET_MINUTES })} tone={late.length > 0 ? "danger" : undefined} />
            </StatGrid>
          </Panel>
        )}

        {can("tables.view") && (
          <Panel title={t("Tables")} icon={LayoutGrid} href="/tables/live" linkLabel={t("Table board")} query={board} what={t("tables")}>
            {board.data && (
              <StatGrid>
                <Stat label={t("Tables in use")} value={fmt.number(board.data.tables.filter((x) => x.orderCount > 0).length)} />
                <Stat label={t("Free tables")} value={fmt.number(board.data.tables.filter((x) => x.orderCount === 0).length)} />
                <Stat label={t("Need attention")} value={fmt.number(board.data.counts.ATTENTION_REQUIRED ?? 0)} tone={(board.data.counts.ATTENTION_REQUIRED ?? 0) > 0 ? "warning" : undefined} />
                <Stat label={t("Waiting for payment")} value={fmt.number(board.data.counts.PAYMENT_PENDING ?? 0)} />
              </StatGrid>
            )}
          </Panel>
        )}

        {can("tables.manage") && <TableAssignmentsPanel branchId={branchId} />}

        {can("reservations.manage") && (
          <Panel
            title={t("Today's reservations")}
            icon={CalendarClock}
            href="/reservations"
            query={reservations}
            what={t("reservations")}
            isEmpty={upcoming.length === 0}
            empty={t("No reservations for today.")}
          >
            <ul className="flex flex-col divide-y divide-border/60 text-sm">
              {upcoming.slice(0, 6).map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="truncate text-foreground">
                    {new Date(r.reservedAt).toLocaleTimeString(fmt.localeTag, { hour: "2-digit", minute: "2-digit" })} · {r.customerName}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{t("{guestCount} guests", { guestCount: r.guestCount })}</span>
                </li>
              ))}
            </ul>
          </Panel>
        )}

        {can("inventory.manage") && (
          <Panel
            title={t("Low stock")}
            icon={Package}
            href="/inventory"
            query={lowStock}
            what={t("stock levels")}
            isEmpty={(lowStock.data?.length ?? 0) === 0}
            empty={t("Everything is above its reorder level.")}
          >
            <ul className="flex flex-col divide-y divide-border/60 text-sm">
              {(lowStock.data ?? []).slice(0, 6).map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="truncate text-foreground">{i.name}</span>
                  <span className="shrink-0 text-xs tabular-nums text-warning">
                    {fmt.quantity(i.currentStock)} {fmt.unit(i.unit)} / {fmt.quantity(i.reorderLevel)}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        )}

        {can("attendance.manage") && <StaffOnShiftPanel branchId={branchId} date={today} />}
        <ApprovalLimitsPanel canEdit={can("settings.manage")} />
        {can("payments.collect") && <TillShiftPanel branchId={branchId} />}
        {can("reports.access") && (
          <Panel
            title={t("Refunds today")}
            icon={RotateCcw}
            href="/reports"
            linkLabel={t("Reports")}
            query={refunds}
            what={t("today's refunds")}
            isEmpty={(refunds.data?.rows.length ?? 0) === 0}
            empty={t("No refunds today.")}
          >
            {/* Columns: date, bill, amount, method, reason, refunded by, approved by */}
            <ul className="flex flex-col divide-y divide-border/60 text-sm">
              {(refunds.data?.rows ?? []).slice(-6).map((r, i) => (
                <li key={i} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0 truncate text-foreground">
                    #{r[1]} · {r[4] || t("no reason given")}
                  </span>
                  <span className="shrink-0 text-right text-xs text-muted-foreground">
                    <span className="block font-medium tabular-nums text-foreground">{fmt.currency(Number(r[2]))}</span>
                    {r[6] ? t("{by}, approved by {approver}", { by: String(r[5]), approver: String(r[6]) }) : String(r[5])}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </div>
  );
}
