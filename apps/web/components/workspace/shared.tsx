"use client";

import Link from "next/link";
import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowRight, Clock, HandCoins, ShieldCheck, UsersRound } from "lucide-react";
import { PayDueDialog } from "@/components/customers/pay-due-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FitValue } from "@/components/ui/fit-value";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useAttendance, useMyShift } from "@/hooks/use-attendance";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { useApprovalLimits, useBillRequests, useTakeBill, type BillRequestRow } from "@/hooks/use-workspace";
import { ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { cn } from "@/lib/utils";

// Building blocks shared by the five RestroFlow role workspaces. Every panel
// shows a loading, error (with retry), empty or data state, and reads through
// the existing API, which enforces the same permissions.

interface QueryLike {
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
  isFetching?: boolean;
}

export function Panel({
  title,
  icon: Icon,
  href,
  linkLabel,
  query,
  what,
  empty,
  isEmpty,
  className,
  action,
  children,
}: {
  title: string;
  icon: LucideIcon;
  /** The full screen behind this panel. */
  href?: string;
  linkLabel?: string;
  query?: QueryLike;
  /** Plain words for what is loading, used in the error message. */
  what?: string;
  empty?: string;
  isEmpty?: boolean;
  className?: string;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  let body: React.ReactNode = children;
  if (query?.isLoading) {
    body = (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="h-5 w-3/5" />
      </div>
    );
  } else if (query?.isError) {
    body = (
      <QueryError
        error={query.error}
        what={what ?? title.toLowerCase()}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
        className="py-4"
      />
    );
  } else if (isEmpty) {
    body = <p className="py-3 text-sm text-muted-foreground">{empty ?? t("Nothing here right now.")}</p>;
  }
  return (
    <Card className={cn("flex flex-col gap-3 p-4", className)} data-testid="workspace-panel" aria-label={title}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
          {title}
        </h2>
        <div className="flex items-center gap-2">
          {action}
          {href && (
            <Link
              href={href}
              className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              {linkLabel ?? t("Open")}
              <ArrowRight className="h-3 w-3" aria-hidden />
            </Link>
          )}
        </div>
      </div>
      {body}
    </Card>
  );
}

/** A single figure, optionally linking to the records behind it. */
export function Stat({
  label,
  value,
  hint,
  tone,
  href,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "warning" | "success" | "danger";
  href?: string;
}) {
  const inner = (
    <div
      className={cn(
        "flex h-full min-w-0 flex-col gap-1 rounded-xl border border-border/80 bg-card p-3",
        tone === "warning" && "border-warning/40",
        tone === "danger" && "border-destructive/40",
        href && "transition-colors hover:border-primary/50",
      )}
    >
      <span className="text-xs text-muted-foreground">{label}</span>
      <FitValue
        value={value}
        max={1.25}
        className={cn(
          "font-semibold text-foreground",
          tone === "danger" && "text-destructive",
          tone === "success" && "text-success",
        )}
      />
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
  return href ? (
    <Link href={href} className="block min-w-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-primary">
      {inner}
    </Link>
  ) : (
    inner
  );
}

/** Up to four columns, by the width of the panel (not the screen): a half-width panel gets two or three. */
export function StatGrid({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(max(8.5rem,calc((100%-2.25rem)/4)),1fr))] gap-3">
      {children}
    </div>
  );
}

/** Dine-in and Takeaway stay distinct everywhere (order types, not roles). */
export function OrderTypeBadge({ type }: { type: string }) {
  const fmt = useStaffFormat();
  return (
    <Badge variant={type === "DINE_IN" ? "secondary" : "outline"} className="shrink-0">
      {fmt.code(type)}
    </Badge>
  );
}

export function minutesSince(iso: string | null | undefined, now = Date.now()): number {
  if (!iso) return 0;
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
}

export function useAgo() {
  const { t } = useI18n();
  return (iso: string | null | undefined) => {
    const m = minutesSince(iso);
    if (m < 1) return t("just now");
    if (m < 60) return t("{minutes} min ago", { minutes: m });
    return t("{hours} h {minutes} min ago", { hours: Math.floor(m / 60), minutes: m % 60 });
  };
}

export function tableLabel(
  t: (k: string, v?: Record<string, string | number>) => string,
  table: { number: string | number; name: string | null } | null | undefined,
  fallback: string,
) {
  if (!table) return fallback;
  return table.name ?? t("Table {number}", { number: table.number });
}

export function WorkspaceHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div>
      <h1 className="text-[28px] font-semibold tracking-tight text-foreground sm:text-[32px]">{title}</h1>
      <p className="text-sm text-muted-foreground">{subtitle}</p>
    </div>
  );
}

/** The approval limits, read only. Only the Owner changes them, in Settings. */
export function ApprovalLimitsPanel({ canEdit }: { canEdit: boolean }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const q = useApprovalLimits();
  const d = q.data;
  return (
    <Panel
      title={t("Approval limits")}
      icon={ShieldCheck}
      href={canEdit ? "/settings/finance" : undefined}
      linkLabel={t("Change in Settings")}
      query={q}
      what={t("approval limits")}
    >
      {d && (
        <div className="flex flex-col gap-2 text-sm">
          <dl className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
            <LimitRow
              label={t("Refunds above")}
              value={fmt.currency(d.refundApprovalLimit, d.currency)}
              note={d.refundApprovalLimit === 0 ? t("Every refund by a cashier needs approval") : undefined}
            />
            <LimitRow
              label={t("Cancellations above")}
              value={fmt.currency(d.cancelApprovalLimit, d.currency)}
              note={d.cancelApprovalLimit === 0 ? t("Every cancellation needs approval") : undefined}
            />
            <LimitRow label={t("Manual discount up to")} value={fmt.percent(d.maxManualDiscountPercent)} />
          </dl>
          {!canEdit && (
            <p className="text-xs text-muted-foreground">
              {t("Only the Owner can change these limits. Ask the Owner if a limit should change.")}
            </p>
          )}
        </div>
      )}
    </Panel>
  );
}

function LimitRow({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex min-w-0 flex-col rounded-lg bg-muted/40 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-semibold text-foreground"><FitValue value={value} max={1} /></dd>
      {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

/**
 * The waiter-to-cashier handoff queue. A cashier takes a bill (so no one else
 * works on it) and settles it through the normal checkout: split, partial and
 * multiple payments work as at the POS.
 */
export function BillRequestsPanel({ branchId, meId }: { branchId: string | null; meId: string | undefined }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const ago = useAgo();
  const q = useBillRequests(branchId);
  const take = useTakeBill(branchId);
  const [settling, setSettling] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows = q.data ?? [];

  const onTake = (row: BillRequestRow, thenSettle: boolean) => {
    setError(null);
    take.mutate(row.id, {
      onSuccess: () => {
        if (thenSettle) setSettling(row.id);
      },
      onError: (e) =>
        setError(
          e instanceof ApiError && e.status === 409
            ? t("Another cashier has already taken bill #{orderNumber}.", { orderNumber: row.orderNumber })
            : t("Could not take bill #{orderNumber}. Try again.", { orderNumber: row.orderNumber }),
        ),
    });
  };

  return (
    <Panel
      title={t("Bills waiters sent to the till")}
      icon={HandCoins}
      query={q}
      what={t("bill requests")}
      isEmpty={rows.length === 0}
      empty={t("No bills waiting. Waiters' bill requests appear here.")}
      action={rows.length > 0 ? <Badge>{rows.length}</Badge> : undefined}
    >
      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <ul className="flex flex-col divide-y divide-border/60">
        {rows.map((r) => {
          const mine = r.takenBy?.id === meId;
          const someoneElse = !!r.takenBy && !mine;
          return (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5" data-testid="bill-request">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                  #{r.orderNumber}
                  <OrderTypeBadge type={r.type} />
                  <span className="truncate text-muted-foreground">
                    {tableLabel(t, r.table, r.guestName ?? t("Takeaway"))}
                  </span>
                </span>
                <span className="text-xs text-muted-foreground">
                  {t("Asked by {name}, {when}", { name: r.requestedBy?.name ?? t("a waiter"), when: ago(r.requestedAt) })}
                  {r.takenBy && ` · ${t("taken by {name}", { name: mine ? t("you") : r.takenBy.name })}`}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-right text-sm tabular-nums">
                  <span className="block font-semibold text-foreground">{fmt.currency(r.due)}</span>
                  {r.received > 0 && (
                    <span className="block text-xs text-muted-foreground">
                      {t("{amount} received", { amount: fmt.currency(r.received) })}
                    </span>
                  )}
                </span>
                {mine ? (
                  <Button size="sm" onClick={() => setSettling(r.id)}>
                    {t("Settle")}
                  </Button>
                ) : (
                  <Button size="sm" variant={someoneElse ? "outline" : "default"} disabled={someoneElse || take.isPending} onClick={() => onTake(r, true)}>
                    {someoneElse ? t("Taken") : t("Take and settle")}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <PayDueDialog
        branchId={branchId}
        orderId={settling}
        open={!!settling}
        onOpenChange={(open) => !open && setSettling(null)}
      />
    </Panel>
  );
}

/** Who is clocked in today (attendance.manage). */
export function StaffOnShiftPanel({ branchId, date }: { branchId: string | null; date: string }) {
  const { t } = useI18n();
  const q = useAttendance(branchId, date, true);
  const onShift = (q.data ?? []).filter((r) => !r.clockOutAt);
  return (
    <Panel
      title={t("Staff on shift")}
      icon={UsersRound}
      href="/attendance"
      query={q}
      what={t("attendance")}
      isEmpty={onShift.length === 0}
      empty={t("Nobody is clocked in right now.")}
      action={onShift.length > 0 ? <Badge variant="secondary">{onShift.length}</Badge> : undefined}
    >
      <ul className="flex flex-wrap gap-2">
        {onShift.map((r) => (
          <li key={r.id} className="rounded-full bg-muted px-3 py-1 text-xs text-foreground">
            {r.user.name}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** The signed-in person's own shift (every role). */
export function MyShiftPanel() {
  const { t } = useI18n();
  const ago = useAgo();
  const q = useMyShift();
  return (
    <Panel title={t("My shift")} icon={Clock} href="/attendance" linkLabel={t("Clock in or out")} query={q} what={t("your shift")}>
      {!q.isLoading && !q.isError && (
        <p className="text-sm text-foreground">
          {q.data && !q.data.clockOutAt
            ? t("Clocked in {when}", { when: ago(q.data.clockInAt) })
            : t("You are not clocked in.")}
        </p>
      )}
    </Panel>
  );
}
