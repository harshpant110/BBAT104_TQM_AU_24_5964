"use client";

import { useState } from "react";
import { History, Landmark, ShieldAlert, TrendingUp, Users } from "lucide-react";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useGst, useProfitLoss } from "@/hooks/use-accounting";
import { useAuditLog } from "@/hooks/use-audit-log";
import { useDashboardSummary, useDashboardTrends } from "@/hooks/use-dashboard";
import { useEmergencyStatus } from "@/hooks/use-emergency-access";
import { useStaff } from "@/hooks/use-staff";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { localDate } from "@/lib/report-dates";
import { ApprovalLimitsPanel, Panel, Stat, StatGrid, StaffOnShiftPanel, WorkspaceHeader, useAgo } from "./shared";
import { ApprovalRequestsPanel } from "./approval-requests-panel";
import { ShiftApprovalsPanel, ShiftHistoryPanel } from "./till-shift-panels";
import type { WorkspaceContext } from "./types";

/**
 * C1 Owner: business overview, revenue, orders, tables and kitchen status
 * (figures only), P&L, GST and trends, staff and manager oversight,
 * approvals, settings, audit and KPIs. No order entry, POS or kitchen panels: the Owner holds none of those permissions (emergency access is
 * separate and time-limited).
 */
export function OwnerWorkspace({ branchId, can, meId, today, monthStart }: WorkspaceContext) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const ago = useAgo();
  const summary = useDashboardSummary(can("dashboard.sales.view") ? branchId : null);
  const trends = useDashboardTrends(can("dashboard.sales.view") ? branchId : null, 90);
  // RestroFlow OWN-007: the Owner's financial panels follow one chosen period.
  const [y, m, d] = today.split("-").map(Number);
  const weekStart = localDate(new Date(y, m - 1, d - 6));
  const [range, setRange] = useState({ from: monthStart, to: today });
  const validRange = !!range.from && !!range.to && range.from <= range.to;
  const period = validRange ? range : { from: monthStart, to: today };
  const pnl = useProfitLoss(can("reports.financial.view") ? branchId : null, period.from, period.to);
  const gst = useGst(can("reports.financial.view") ? branchId : null, period.from, period.to);
  const staff = useStaff();
  const audit = useAuditLog({ page: 1, pageSize: 6 });
  const emergency = useEmergencyStatus(can("emergency.activate"));
  const s = summary.data;
  // OWN-001: daily, weekly and monthly revenue from the same daily trend.
  const revenueSince = (from: string) =>
    (trends.data?.revenue ?? []).filter((d) => d.date >= from).reduce((sum, d) => sum + d.amount, 0);
  const p = pnl.data;
  const activeStaff = (staff.data ?? []).filter((m) => m.isActive !== false);
  const managers = activeStaff.filter((m) => m.role?.name === "RESTAURANT_MANAGER").length;

  return (
    <div className="flex flex-col gap-5">
      <WorkspaceHeader
        title={t("Owner workspace")}
        subtitle={t("How the business is doing, who is working and what needs your decision")}
      />

      {can("dashboard.sales.view") && (
        <Panel title={t("Today")} icon={TrendingUp} href="/dashboard" linkLabel={t("Sales dashboard")} query={summary} what={t("today's figures")}>
          {s && (
            <StatGrid>
              <Stat label={t("Revenue today")} value={fmt.currency(s.todayRevenue)} href="/dashboard" />
              <Stat label={t("Revenue, last 7 days")} value={trends.data ? fmt.currency(revenueSince(weekStart)) : "…"} />
              <Stat label={t("Revenue this month")} value={trends.data ? fmt.currency(revenueSince(monthStart)) : "…"} />
              <Stat label={t("Orders today")} value={fmt.number(s.todayOrders)} />
              <Stat
                label={t("Still owed on open bills")}
                value={fmt.currency(s.pendingPayments.balance)}
                hint={t("{count} part-paid bills", { count: s.pendingPayments.count })}
                tone={s.pendingPayments.count > 0 ? "warning" : undefined}
              />
              <Stat label={t("Tables in use")} value={`${s.tables.occupied} / ${s.tables.available + s.tables.occupied + s.tables.reserved + s.tables.cleaning}`} />
              <Stat
                label={t("Kitchen tickets in progress")}
                value={fmt.number(s.kitchenQueue.new + s.kitchenQueue.accepted + s.kitchenQueue.preparing)}
                hint={t("{count} ready to serve", { count: s.kitchenQueue.ready })}
              />
            </StatGrid>
          )}
        </Panel>
      )}

      {can("reports.financial.view") && (
        <Panel title={t("Profit and tax")} icon={Landmark} href="/accounting" linkLabel={t("Accounting")} query={pnl} what={t("profit and loss")}>
          <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="owner-period">
            <Button size="sm" variant={range.from === weekStart && range.to === today ? "default" : "outline"} onClick={() => setRange({ from: weekStart, to: today })}>
              {t("Last 7 days")}
            </Button>
            <Button size="sm" variant={range.from === monthStart && range.to === today ? "default" : "outline"} onClick={() => setRange({ from: monthStart, to: today })}>
              {t("This month")}
            </Button>
            <Input aria-label={t("Report from date")} type="date" className="h-9 w-40" value={range.from} max={today} onChange={(e) => setRange({ ...range, from: e.target.value })} />
            <Input aria-label={t("Report to date")} type="date" className="h-9 w-40" value={range.to} max={today} onChange={(e) => setRange({ ...range, to: e.target.value })} />
            {!validRange && <span role="alert" className="text-xs text-destructive">{t("The start date must be on or before the end date.")}</span>}
          </div>
          {p && (
            <StatGrid>
              <Stat label={t("Net sales")} value={fmt.currency(p.netSales)} hint={t("{count} bills", { count: p.orders })} />
              <Stat label={t("Expenses and payroll")} value={fmt.currency(p.totalExpenses + p.payrollCost)} />
              <Stat label={t("Net profit")} value={fmt.currency(p.netProfit)} tone={p.netProfit < 0 ? "danger" : "success"} />
              <Stat label={t("Refunds")} value={fmt.currency(p.refunds)} />
              <Stat label={t("Tax collected (GST)")} value={gst.data ? fmt.currency(gst.data.totalTax) : "…"} hint={gst.data ? t("on {amount} taxable", { amount: fmt.currency(gst.data.totalTaxable) }) : undefined} />
            </StatGrid>
          )}
        </Panel>
      )}

      {can("dashboard.sales.view") && (
        <TrendChart
          title={t("Revenue, last 30 days")}
          icon={TrendingUp}
          data={(trends.data?.revenue ?? []).slice(-30)}
          valueKey="amount"
          color="var(--success)"
          valueFormatter={(v) => fmt.currency(v)}
          isLoading={trends.isLoading}
          emptyMessage={t("No sales recorded in this period yet.")}
        />
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {(can("discounts.unlimited") || can("orders.cancel.approve")) && <ApprovalRequestsPanel branchId={branchId} meId={meId} />}
        {can("accounting.manage") && <ShiftApprovalsPanel branchId={branchId} meId={meId} />}
        {can("reports.financial.view") && <ShiftHistoryPanel branchId={branchId} from={period.from} to={period.to} />}
        {can("users.manage") && (
          <Panel title={t("Team")} icon={Users} href="/team" linkLabel={t("Manage staff")} query={staff} what={t("staff")}>
            {staff.data && (
              <StatGrid>
                <Stat label={t("Active staff")} value={fmt.number(activeStaff.length)} />
                <Stat label={t("Managers")} value={fmt.number(managers)} />
              </StatGrid>
            )}
          </Panel>
        )}
        {can("attendance.manage") && <StaffOnShiftPanel branchId={branchId} date={today} />}
        <ApprovalLimitsPanel canEdit={can("settings.manage")} />
        {can("emergency.activate") && (
          <Panel title={t("Emergency access")} icon={ShieldAlert} query={emergency} what={t("emergency access")}>
            {emergency.data && (
              <p className="text-sm text-foreground">
                {emergency.data.active ? (
                  <>
                    <Badge variant="destructive" className="mr-2">{t("Active")}</Badge>
                    {t("Until {time}: {reason}", {
                      time: new Date(emergency.data.active.expiresAt).toLocaleTimeString(fmt.localeTag, { hour: "2-digit", minute: "2-digit" }),
                      reason: emergency.data.active.reason,
                    })}
                  </>
                ) : (
                  t("Not active. Start it from your account menu only when no manager or cashier can cover; it ends by itself.")
                )}
              </p>
            )}
          </Panel>
        )}
      </div>

      {can("audit_log.view") && (
        <Panel
          title={t("Recent activity")}
          icon={History}
          href="/settings/audit-log"
          linkLabel={t("Full audit log")}
          query={audit}
          what={t("the audit log")}
          isEmpty={(audit.data?.data.length ?? 0) === 0}
          empty={t("No activity recorded yet.")}
        >
          <ul className="flex flex-col divide-y divide-border/60 text-sm">
            {(audit.data?.data ?? []).map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 truncate text-foreground">
                  <span className="font-medium">{e.user?.name ?? t("System")}</span> · {fmt.code(e.action.replaceAll(".", "_"))}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{ago(e.createdAt)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
