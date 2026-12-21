"use client";

import { useStaffFormat, type StaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useAttendance, useAttendanceRange, useClock, useMyShift } from "@/hooks/use-attendance";
import { useBranch } from "@/hooks/use-branch";
import { useHrActions, useMyLeave } from "@/hooks/use-hr";
import { localDate } from "@/lib/report-dates";
import { toast } from "@/lib/toast";
import { ApiError } from "@/lib/api";

const time = (fmt: StaffFormat, iso: string) =>
  new Date(iso).toLocaleTimeString(fmt.localeTag, { hour: "2-digit", minute: "2-digit" });

function workedMinutes(from: string, to: string | null, breakMinutes = 0) {
  const raw = Math.max(0, Math.round(((to ? new Date(to) : new Date()).getTime() - new Date(from).getTime()) / 60000));
  return Math.max(0, raw - breakMinutes);
}

function formatMinutes(mins: number) {
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function duration(from: string, to: string | null, breakMinutes = 0) {
  return formatMinutes(workedMinutes(from, to, breakMinutes));
}

function LeaveRequestCard({ branchId }: { branchId: string | null }) {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const { data: mine } = useMyLeave();
  const { requestLeave } = useHrActions(branchId);
  const today = localDate(new Date());
  const [f, setF] = useState({ type: "ANNUAL", startDate: today, endDate: today, reason: "" });
  return (
    <Card className="flex flex-col gap-3 p-5">
      <p className="text-sm font-medium text-foreground">{t("Request leave")}</p>
      <div className="flex flex-wrap gap-2">
        <select
          aria-label={t("Leave type")}
          value={f.type}
          onChange={(e) => setF({ ...f, type: e.target.value })}
          className="rounded-lg border border-border bg-background px-2 py-1.5 text-sm"
        >
          <option value="ANNUAL">{t("Annual")}</option>
          <option value="SICK">{t("Sick")}</option>
          <option value="UNPAID">{t("Unpaid")}</option>
          <option value="OTHER">{t("Other")}</option>
        </select>
        <input aria-label={t("Leave start date")} type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} className="rounded-lg border border-border bg-background px-2 py-1.5 text-sm" />
        <input aria-label={t("Leave end date")} type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} className="rounded-lg border border-border bg-background px-2 py-1.5 text-sm" />
        <input aria-label={t("Reason (optional)")} placeholder={t("Reason (optional)")} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} className="min-w-40 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 text-sm" />
        <Button
          size="sm"
          disabled={!branchId || requestLeave.isPending}
          onClick={() =>
            requestLeave.mutate(
              { ...f, reason: f.reason || undefined },
              {
                onSuccess: () => toast.success(t("Leave requested")),
                onError: (e) => toast.error(e instanceof ApiError ? e.message : t("Could not request leave")),
              },
            )
          }
        >
          {t("Request")}
        </Button>
      </div>
      {mine && mine.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
          {mine.slice(0, 5).map((l) => (
            <li key={l.id}>
              {fmt.day(l.startDate)} → {fmt.day(l.endDate)} · {fmt.code(l.type)} · {fmt.code(l.status)}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function AttendancePage() {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const { branchId } = useBranch();
  const { data: me } = useCurrentUser();
  const canManage = hasPermission(me?.user, "attendance.manage");
  // The Owner is not an employee: no clock-in or leave, only the team's attendance.
  const isOwner = me?.user.roleName === "OWNER";
  const { data: shift, isLoading: shiftLoading } = useMyShift();
  const { clockIn, clockOut } = useClock(branchId);
  const [view, setView] = useState<"day" | "history">("day");
  const [date, setDate] = useState(() => localDate(new Date()));
  const [range, setRange] = useState(() => {
    const end = localDate(new Date());
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return { from: localDate(d), to: end };
  });
  const { data: records, isLoading, isError: dayError } = useAttendance(branchId, date, canManage && view === "day");
  const { data: history, isLoading: historyLoading, isError: historyError } = useAttendanceRange(branchId, range.from, range.to, canManage && view === "history");
  const shown = view === "day" ? (records ?? []) : (history ?? []);
  const loadingList = view === "day" ? isLoading : historyLoading;
  const listError = view === "day" ? dayError : historyError;
  const activeCount = shown.filter((r) => !r.clockOutAt).length;
  const totalMins = shown.reduce((sum, r) => sum + workedMinutes(r.clockInAt, r.clockOutAt, r.breakMinutes ?? 0), 0);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{t("Attendance")}</h1>
        <p className="text-sm text-muted-foreground">
          {isOwner ? t("Who worked when. As the Owner you do not clock in or request leave.") : t("Clock in and out of your shift")}
        </p>
      </div>

      {(!isOwner || shift) && (
      <Card className="flex items-center justify-between gap-4 p-5">
        {shiftLoading ? (
          <Skeleton className="h-10 w-48" />
        ) : shift ? (
          <>
            <div>
              <p className="text-sm font-medium text-foreground">{t("On shift since {time}", { time: time(fmt, shift.clockInAt) })}</p>
              <p className="text-xs text-muted-foreground">{t("{duration} so far", { duration: duration(shift.clockInAt, null) })}</p>
            </div>
            <Button
              variant="outline"
              disabled={clockOut.isPending}
              onClick={() =>
                clockOut.mutate(undefined, {
                  onSuccess: () => toast.success(t("Clocked out")),
                  onError: (e) => toast.error(e instanceof ApiError ? e.message : t("Could not clock out")),
                })
              }
            >
              {t("Clock out")}
            </Button>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t("You are not clocked in.")}</p>
            <Button
              disabled={!branchId || clockIn.isPending}
              onClick={() =>
                clockIn.mutate(undefined, {
                  onSuccess: () => toast.success(t("Clocked in")),
                  onError: (e) => toast.error(e instanceof ApiError ? e.message : t("Could not clock in")),
                })
              }
            >
              {t("Clock in")}
            </Button>
          </>
        )}
      </Card>
      )}

      {!isOwner && <LeaveRequestCard branchId={branchId} />}

      {canManage && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex gap-1 rounded-lg border border-border p-1">
              <button
                type="button"
                aria-pressed={view === "day"}
                onClick={() => setView("day")}
                className={`rounded-md px-3 py-1 text-sm ${view === "day" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary"}`}
              >
                {t("Day")}
              </button>
              <button
                type="button"
                aria-pressed={view === "history"}
                onClick={() => setView("history")}
                className={`rounded-md px-3 py-1 text-sm ${view === "history" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary"}`}
              >
                {t("History")}
              </button>
            </div>
            {view === "day" ? (
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                aria-label={t("Date")}
                className="w-fit rounded-lg border border-border bg-background px-3 py-1.5 text-sm"
              />
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={range.from}
                  onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
                  aria-label={t("From date")}
                  className="w-fit rounded-lg border border-border bg-background px-3 py-1.5 text-sm"
                />
                <span className="text-sm text-muted-foreground">–</span>
                <input
                  type="date"
                  value={range.to}
                  onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
                  aria-label={t("To date")}
                  className="w-fit rounded-lg border border-border bg-background px-3 py-1.5 text-sm"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-3">
            <Card className="p-4">
              <p className="text-xs text-muted-foreground">{t("Shifts")}</p>
              <p className="text-2xl font-semibold tabular-nums text-foreground">{shown.length}</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-muted-foreground">{t("On shift")}</p>
              <p className="text-2xl font-semibold tabular-nums text-foreground">{activeCount}</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-muted-foreground">{t("Total hours")}</p>
              <p className="text-2xl font-semibold tabular-nums text-foreground">{formatMinutes(totalMins)}</p>
            </Card>
          </div>

          <Card className="flex flex-col divide-y divide-border p-2">
            {listError ? (
              <p role="alert" className="p-6 text-center text-sm text-destructive">{t("Could not load attendance records. Try again.")}</p>
            ) : loadingList ? (
              <div className="p-4">
                <Skeleton className="h-14 rounded-lg" />
              </div>
            ) : shown.length > 0 ? (
              shown.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 text-sm">
                  <div className="flex flex-col">
                    <span className="font-medium text-foreground">{r.user.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {fmt.day(r.clockInAt.slice(0, 10))}
                      {r.note ? ` · ${r.note}` : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge variant={r.clockOutAt ? "secondary" : "default"}>
                      {r.clockOutAt ? t("Completed") : t("On shift")}
                    </Badge>
                    <span className="tabular-nums text-muted-foreground">
                      {time(fmt, r.clockInAt)} – {r.clockOutAt ? time(fmt, r.clockOutAt) : t("now")} ·{" "}
                      {duration(r.clockInAt, r.clockOutAt, r.breakMinutes ?? 0)}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <p className="p-6 text-center text-sm text-muted-foreground">
                {view === "day" ? t("No attendance records for this day.") : t("No attendance records in this date range.")}
              </p>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
