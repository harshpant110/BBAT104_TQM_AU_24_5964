"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  RefreshCw,
  Users,
} from "lucide-react";
import type { ReservationStatusDto } from "@nodedr-restaurant/types";
import { ChannelBadge } from "@/components/orders/channel-badges";
import { ReservationManageDialog } from "@/components/reservations/reservation-manage-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useBranch } from "@/hooks/use-branch";
import {
  useReservationCalendar,
  type Reservation,
  type ReservationCalendarDay,
  type ReservationCalendarItem,
} from "@/hooks/use-reservations";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import {
  currentMonthInZone,
  filterReservationsForDate,
  formatCalendarDayHeading,
  formatMonthHeading,
  monthGridDays,
  shiftMonth,
} from "@/lib/reservation-calendar";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const STATUS_STYLES: Record<ReservationStatusDto, string> = {
  RESERVED: "bg-secondary text-muted-foreground",
  CONFIRMED: "bg-primary/10 text-primary",
  ARRIVED: "bg-success/10 text-success",
  COMPLETED: "bg-muted text-muted-foreground",
  CANCELLED: "bg-destructive/10 text-destructive",
  NO_SHOW: "bg-destructive/10 text-destructive",
};

function toManageableReservation(item: ReservationCalendarItem): Reservation {
  return {
    id: item.id,
    customerName: item.customerName,
    phone: item.phone ?? null,
    email: item.email ?? null,
    guestCount: item.guestCount,
    reservedAt: item.reservedAt,
    durationMinutes: item.durationMinutes,
    tableId: item.tableId,
    table: item.table,
    specialRequests: item.specialRequests,
    deposit: item.deposit ?? null,
    depositStatus: item.depositStatus ?? "NONE",
    depositAppliedOrderId: item.depositAppliedOrderId ?? null,
    depositPayments: item.depositPayments ?? [],
    status: item.status,
    channel: item.channel,
  };
}

export default function ReservationCalendarPage() {
  const { branchId } = useBranch();
  return branchId ? <CalendarWorkspace key={branchId} branchId={branchId} /> : null;
}

function CalendarWorkspace({ branchId }: { branchId: string }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const { data: me } = useCurrentUser();
  const canManage = hasPermission(me?.user, "reservations.manage");

  const [monthOverride, setMonthOverride] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [managing, setManaging] = useState<Reservation | null>(null);

  const query = useReservationCalendar(branchId, monthOverride ?? undefined);
  const data = query.data;
  const timezone = data?.timezone ?? "UTC";
  const today = data?.today ?? "";
  const month = monthOverride ?? data?.month ?? currentMonthInZone(timezone);
  const effectiveSelected =
    selectedDate && selectedDate.startsWith(`${month}-`)
      ? selectedDate
      : today.startsWith(`${month}-`)
        ? today
        : `${month}-01`;

  const cells = useMemo(() => monthGridDays(month), [month]);
  const dayStats = useMemo(() => {
    const map = new Map<string, ReservationCalendarDay>();
    for (const d of data?.days ?? []) map.set(d.date, d);
    return map;
  }, [data?.days]);

  const selectedDayStat = dayStats.get(effectiveSelected) ?? null;
  const selectedBookings = useMemo(
    () =>
      data ? filterReservationsForDate(data.reservations, effectiveSelected) : [],
    [data, effectiveSelected],
  );

  const goToday = () => {
    setMonthOverride(null);
    setSelectedDate(data?.today ?? null);
  };

  const monthTotal = (data?.days ?? []).reduce((s, d) => s + d.count, 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("Read-only view")}
          </p>
          <h1 className="text-[32px] font-semibold tracking-tight text-foreground">
            {t("Reservation Calendar")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("Monthly overview of bookings using restaurant time zone ({zone}).", {
              zone: timezone,
            })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden />
            {t("Refresh")}
          </Button>
          {canManage && (
            <Button size="sm" nativeButton={false} render={<Link href="/reservations" />}>
              <ExternalLink className="mr-1.5 h-4 w-4" aria-hidden />
              {t("Manage reservations")}
            </Button>
          )}
        </div>
      </div>

      {data?.access === "summary" && (
        <p className="rounded-xl border border-border bg-secondary/40 px-4 py-3 text-sm text-muted-foreground">
          {t("Showing aggregate booking and cover counts only. Guest details are restricted to front-of-house staff.")}
        </p>
      )}
      {data?.access === "operational" && (
        <p className="rounded-xl border border-border bg-secondary/40 px-4 py-3 text-sm text-muted-foreground">
          {t("Read-only operational schedule. Guest contact and deposit details are restricted to reservation managers.")}
        </p>
      )}

      {query.isError && (
        <Card className="flex flex-col items-start gap-3 border-destructive/40 bg-destructive/5 p-5" role="alert">
          <p className="text-sm font-medium text-destructive">
            {t("Could not load reservation calendar. Try again.")}
          </p>
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
            {t("Retry")}
          </Button>
        </Card>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-5 w-5 text-primary" aria-hidden />
              <h2 className="text-lg font-semibold text-foreground" data-testid="calendar-month-heading">
                {formatMonthHeading(month, fmt.localeTag)}
              </h2>
              {data && (
                <Badge variant="secondary" className="tabular-nums">
                  {t("{count} bookings", { count: monthTotal })}
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={t("Previous month")}
                onClick={() => {
                  const next = shiftMonth(month, -1);
                  setMonthOverride(next);
                  setSelectedDate(`${next}-01`);
                }}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="sm" onClick={goToday}>
                {t("Today")}
              </Button>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={t("Next month")}
                onClick={() => {
                  const next = shiftMonth(month, 1);
                  setMonthOverride(next);
                  setSelectedDate(`${next}-01`);
                }}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 pb-2 text-center text-xs font-medium text-muted-foreground">
            {WEEKDAYS.map((day) => (
              <div key={day} className="py-1">
                {t(day)}
              </div>
            ))}
          </div>

          {query.isPending ? (
            <div className="grid grid-cols-7 gap-1.5" aria-busy="true">
              {Array.from({ length: 35 }).map((_, i) => (
                <Skeleton key={i} className="h-16 rounded-xl sm:h-20" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-7 gap-1.5" role="grid" aria-label={t("Reservation Calendar")}>
              {cells.map((cell) => {
                const stat = dayStats.get(cell.date);
                const isSelected = cell.date === effectiveSelected;
                const isToday = cell.date === today;
                return (
                  <button
                    key={cell.date}
                    type="button"
                    disabled={!cell.inMonth}
                    aria-pressed={isSelected}
                    aria-label={
                      stat
                        ? t("{date}: {count} reservations", {
                            date: cell.date,
                            count: stat.count,
                          })
                        : cell.date
                    }
                    onClick={() => setSelectedDate(cell.date)}
                    className={cn(
                      "flex h-16 flex-col items-start justify-between rounded-xl border p-1.5 text-left transition-colors sm:h-20 sm:p-2",
                      cell.inMonth
                        ? "bg-background hover:border-primary/40 hover:bg-secondary/40"
                        : "cursor-default border-transparent bg-muted/30 text-muted-foreground/40",
                      isSelected && cell.inMonth && "border-primary bg-primary/5 ring-1 ring-primary",
                      !isSelected && isToday && cell.inMonth && "border-primary/60",
                    )}
                  >
                    <span
                      className={cn(
                        "inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium tabular-nums",
                        isToday && cell.inMonth && "bg-primary text-primary-foreground",
                      )}
                    >
                      {cell.dayNumber}
                    </span>
                    {cell.inMonth && stat && (
                      <span className="flex w-full items-center justify-between gap-1">
                        <span className="inline-flex items-center rounded-md bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-primary sm:text-[11px]">
                          {stat.count}
                        </span>
                        <span className="hidden text-[10px] tabular-nums text-muted-foreground sm:inline">
                          {stat.guests > 0 ? t("{count}p", { count: stat.guests }) : ""}
                        </span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="flex flex-col gap-4 p-5" data-testid="calendar-day-panel">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("Selected date")}
            </p>
            <h3 className="mt-1 text-lg font-semibold text-foreground">
              {formatCalendarDayHeading(effectiveSelected, fmt.localeTag)}
            </h3>
            {selectedDayStat && (
              <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                {t("{count} reservations · {guests} active guests", {
                  count: selectedDayStat.count,
                  guests: selectedDayStat.guests,
                })}
              </p>
            )}
          </div>

          {query.isPending ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-16 rounded-xl" />
              <Skeleton className="h-16 rounded-xl" />
            </div>
          ) : data?.access === "summary" ? (
            selectedDayStat ? (
              <div className="rounded-xl border border-border bg-secondary/40 p-4 text-sm">
                <p className="font-medium text-foreground">
                  {t("{count} total bookings", { count: selectedDayStat.count })}
                </p>
                <p className="mt-1 text-muted-foreground">
                  {t("{active} active · {guests} expected guests", {
                    active: selectedDayStat.activeCount,
                    guests: selectedDayStat.guests,
                  })}
                </p>
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                {t("No reservations for this date.")}
              </p>
            )
          ) : selectedBookings.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              {t("No reservations for this date.")}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {selectedBookings.map((r) => (
                <li
                  key={r.id}
                  className="flex flex-col gap-2 rounded-xl border border-border bg-background p-3.5 text-sm"
                  data-testid="calendar-booking-item"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                        <span>{r.customerName}</span>
                        <ChannelBadge channel={r.channel} />
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="h-3 w-3" aria-hidden />
                          {new Date(r.reservedAt).toLocaleTimeString(fmt.localeTag, {
                            timeZone: timezone,
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Users className="h-3 w-3" aria-hidden />
                          {t("{guestCount} guests", { guestCount: r.guestCount })}
                        </span>
                        {r.table && (
                          <span>
                            {r.table.name ?? t("Table {number}", { number: r.table.number })}
                          </span>
                        )}
                      </p>
                    </div>
                    <Badge variant="secondary" className={cn("font-medium", STATUS_STYLES[r.status])}>
                      {fmt.code(r.status)}
                    </Badge>
                  </div>

                  {r.specialRequests && (
                    <p className="rounded-lg bg-secondary/40 px-2.5 py-1.5 text-xs text-muted-foreground">
                      {r.specialRequests}
                    </p>
                  )}

                  {data?.access === "full" && (r.phone || r.email) && (
                    <p className="text-xs text-muted-foreground">
                      {[r.phone, r.email].filter(Boolean).join(" · ")}
                    </p>
                  )}

                  {canManage && data?.access === "full" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="self-start"
                      onClick={() => setManaging(toManageableReservation(r))}
                    >
                      {t("Open details")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {canManage && (
        <ReservationManageDialog
          branchId={branchId}
          reservation={managing}
          open={!!managing}
          onOpenChange={(open) => !open && setManaging(null)}
        />
      )}
    </div>
  );
}
