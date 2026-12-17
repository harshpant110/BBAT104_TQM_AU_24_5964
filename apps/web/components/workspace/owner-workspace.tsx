"use client";

import { History, Landmark, ShieldAlert, TrendingUp, Users } from "lucide-react";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { Badge } from "@/components/ui/badge";
import { useGst, useProfitLoss } from "@/hooks/use-accounting";
import { useAuditLog } from "@/hooks/use-audit-log";
import { useDashboardSummary, useDashboardTrends } from "@/hooks/use-dashboard";
import { useEmergencyStatus } from "@/hooks/use-emergency-access";
import { useStaff } from "@/hooks/use-staff";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { ApprovalLimitsPanel, Panel, Stat, StatGrid, StaffOnShiftPanel, WorkspaceHeader, useAgo } from "./shared";
import { ShiftApprovalsPanel, ShiftHistoryPanel } from "./till-shift-panels";
import type { WorkspaceContext } from "./types";

/**
 * C1 Owner: business overview, revenue, P&L, GST and trends, staff and
 * manager oversight, settings, audit and KPIs. No POS, cashier or kitchen
 * panels: the Owner holds none of those permissions (emergency access is
 * separate and time-limited).
 */
export function OwnerWorkspace({ branchId, can, meId, today, monthStart }: WorkspaceContext) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const ago = useAgo();
  const summary = useDashboardSummary(can("dashboard.sales.view") ? branchId : null);
  const trends = useDashboardTrends(can("dashboard.sales.view") ? branchId : null, 30);
  const pnl = useProfitLoss(can("reports.financial.view") ? branchId : null, monthStart, today);
  const gst = useGst(can("reports.financial.view") ? branchId : null, monthStart, today);
  const staff = useStaff();
  const audit = useAuditLog({ page: 1, pageSize: 6 });
  const emergency = useEmergencyStatus(can("emergency.activate"));
  const s = summary.data;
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
              <Stat label={t("Orders today")} value={fmt.number(s.todayOrders)} />
              <Stat
                label={t("Still owed on open bills")}
                value={fmt.currency(s.pendingPayments.balance)}
                hint={t("{count} part-paid bills", { count: s.pendingPayments.count })}
                tone={s.pendingPayments.count > 0 ? "warning" : undefined}
              />
              <Stat label={t("Tables in use")} value={`${s.tables.occupied} / ${s.tables.available + s.tables.occupied + s.tables.reserved + s.tables.cleaning}`} />
            </StatGrid>
          )}
        </Panel>
      )}

      {can("reports.financial.view") && (
        <Panel title={t("This month: profit and tax")} icon={Landmark} href="/accounting" linkLabel={t("Accounting")} query={pnl} what={t("profit and loss")}>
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
          data={trends.data?.revenue ?? []}
          valueKey="amount"
          color="var(--success)"
          valueFormatter={(v) => fmt.currency(v)}
          isLoading={trends.isLoading}
          emptyMessage={t("No sales recorded in this period yet.")}
        />
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {can("accounting.manage") && <ShiftApprovalsPanel branchId={branchId} meId={meId} />}
        {can("reports.financial.view") && <ShiftHistoryPanel branchId={branchId} from={monthStart} to={today} />}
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
