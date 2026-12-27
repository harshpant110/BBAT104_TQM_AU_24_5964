import { useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight, Clock, ExternalLink, RefreshCw, Users } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { useLive } from "../live";
import { asButton, Button, Card, clock, dayName, Mark, Skeleton } from "../ui";
import { dateOf, many, t, zone } from "../words";
import { type Booking, guestName, STATES, tableOf, useBookingWindow, Way } from "./Bookings";

type Day = { day: string; count: number; active: number; guests: number };
type Month = { access: "full" | "operational" | "summary"; days: Day[]; bookings: Booking[] };
const small = "text-xs font-medium tracking-wide text-muted-foreground uppercase";
const notice = "rounded-xl border border-border bg-secondary/40 px-4 py-3 text-sm text-muted-foreground";
const nothing = "rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground";
const LIMITS = {
  full: "",
  operational: t("Read-only operational schedule. Guest contact and deposit details are restricted to reservation managers."),
  summary: t("Showing aggregate booking and cover counts only. Guest details are restricted to front-of-house staff."),
};

const add = (day: string, days: number) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
const nextMonth = (first: string, by: number) => new Date(Date.UTC(+first.slice(0, 4), +first.slice(5, 7) - 1 + by)).toISOString().slice(0, 10);

/** How many come on each day of a month, and who comes on the chosen one. Nothing is changed here. */
export function BookingCalendar() {
  const today = dateOf(new Date().toISOString());
  const [day, setDay] = useState(today);
  const first = `${day.slice(0, 7)}-01`;
  const { data, error } = useLive<Month>(`bookings/month?month=${first}`);
  const queries = useQueryClient();
  const { open } = useBookingWindow();
  const again = () => void queries.invalidateQueries({ queryKey: ["live", `bookings/month?month=${first}`] });
  const counts = new Map(data?.days.map((one) => [one.day, one]));
  const chosen = counts.get(day);
  const there = data?.bookings.filter((one) => dateOf(one.starts_at) === day) ?? [];
  const start = add(first, -new Date(first).getUTCDay()); // weeks begin on Sunday
  const weeks = Math.ceil((Date.parse(nextMonth(first, 1)) - Date.parse(start)) / 604_800_000);
  const cells = Array.from({ length: weeks * 7 }, (_, n) => add(start, n));
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className={small}>{t("Read-only view")}</p>
          <h1 className="text-[32px] leading-normal">{t("Reservation Calendar")}</h1>
          <p className="text-sm text-muted-foreground">{t("Monthly overview of bookings using restaurant time zone ({zone}).", { zone })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="small" onClick={again}>
            <RefreshCw aria-hidden className="mr-1.5" /> {t("Refresh")}
          </Button>
          {data?.access === "full" && (
            <Link to="/reservations" className={asButton("main", "small")}>
              <ExternalLink aria-hidden className="mr-1.5" /> {t("Manage reservations")}
            </Link>
          )}
        </div>
      </header>
      {data && LIMITS[data.access] && <p className={notice}>{LIMITS[data.access]}</p>}
      {error && !data && (
        <Card role="alert" className="items-start gap-3 border-destructive/40 bg-destructive/5 p-5!">
          <p className="text-sm font-medium text-destructive">{t("Could not load reservation calendar. Try again.")}</p>
          <Button size="small" onClick={again}>
            {t("Retry")}
          </Button>
        </Card>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="block sm:p-5!">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <CalendarDays aria-hidden className="size-5 text-primary" />
              <span aria-live="polite">{dayName(first, { month: "long", year: "numeric" })}</span>
              {data && <Mark>{t("{count} bookings", { count: data.days.reduce((sum, one) => sum + one.count, 0) })}</Mark>}
            </h2>
            <div className="flex items-center gap-1.5">
              <Button size="small-icon" aria-label={t("Previous month")} onClick={() => setDay(nextMonth(first, -1))}>
                <ChevronLeft aria-hidden />
              </Button>
              <Button size="small" onClick={() => setDay(today)}>
                {t("Today")}
              </Button>
              <Button size="small-icon" aria-label={t("Next month")} onClick={() => setDay(nextMonth(first, 1))}>
                <ChevronRight aria-hidden />
              </Button>
            </div>
          </div>
          <div aria-hidden className="grid grid-cols-7 gap-1 pb-2 text-center text-xs font-medium text-muted-foreground">
            {cells.slice(0, 7).map((one) => (
              <span key={one} className="py-1">
                {dayName(one, { weekday: "short" })}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1.5" aria-busy={!data}>
            {cells.map((one) =>
              data ? (
                <DayTile
                  key={one}
                  day={one}
                  count={counts.get(one)}
                  here={one.startsWith(first.slice(0, 7))}
                  today={one === today}
                  chosen={one === day}
                  onPick={setDay}
                />
              ) : (
                <Skeleton key={one} className="h-16 rounded-xl! sm:h-20" />
              ),
            )}
          </div>
        </Card>
        <Card className="gap-4 px-5!">
          <div>
            <p className={small}>{t("Selected date")}</p>
            <h3 className="mt-1 text-lg font-semibold">{dayName(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</h3>
            {chosen && (
              <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                {t("{count} reservations · {guests} active guests", { count: chosen.count, guests: chosen.guests })}
              </p>
            )}
          </div>
          {!data ? (
            [1, 2].map((n) => <Skeleton key={n} className="h-16 rounded-xl!" />)
          ) : !chosen ? (
            <p className={nothing}>{t("No reservations for this date.")}</p>
          ) : data.access === "summary" ? (
            <div className="rounded-xl border border-border bg-secondary/40 p-4 text-sm">
              <p className="font-medium">{many(chosen.count, "{n} total booking", "{n} total bookings")}</p>
              <p className="mt-1 text-muted-foreground">{t("{active} active · {guests} expected guests", { active: chosen.active, guests: chosen.guests })}</p>
            </div>
          ) : (
            <ul className="flex flex-col gap-3">
              {there.map((one) => (
                <Visit key={one.id} booking={one} onOpen={data.access === "full" ? () => open(one.id) : undefined} />
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function DayTile({
  day,
  count,
  here,
  today,
  chosen,
  onPick,
}: {
  day: string;
  count?: Day;
  here: boolean;
  today: boolean;
  chosen: boolean;
  onPick: (day: string) => void;
}) {
  const look = !here
    ? "border-transparent bg-muted/30 text-muted-foreground/40"
    : `bg-background hover:border-primary/40 hover:bg-secondary/40 ${chosen ? "border-primary! bg-primary/5! ring-1 ring-primary" : today ? "border-primary/60" : "border-border"}`;
  return (
    <button
      type="button"
      disabled={!here}
      aria-pressed={chosen}
      aria-label={count ? t("{date}: {count} reservations", { date: dayName(day), count: count.count }) : dayName(day)}
      onClick={() => onPick(day)}
      className={`flex h-16 flex-col items-start justify-between rounded-xl border p-1.5 text-left transition-colors sm:h-20 sm:p-2 ${look}`}
    >
      <span
        className={`grid size-6 place-items-center rounded-full text-xs font-medium tabular-nums ${today && here ? "bg-primary text-primary-foreground" : ""}`}
      >
        {Number(day.slice(8))}
      </span>
      {here && count && (
        <span className="flex w-full items-center justify-between gap-1 text-[10px] tabular-nums">
          <span className="rounded-md bg-primary/15 px-1.5 py-0.5 font-semibold text-primary sm:text-[11px]">{count.count}</span>
          {count.guests > 0 && <span className="hidden text-muted-foreground sm:inline">{t("{count}p", { count: count.guests })}</span>}
        </span>
      )}
    </button>
  );
}

function Visit({ booking, onOpen }: { booking: Booking; onOpen?: () => void }) {
  const state = STATES[booking.status];
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-border bg-background p-3.5 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-1.5 font-semibold">
            {guestName(booking)} <Way booking={booking} />
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums [&_svg]:size-3">
            <span className="flex items-center gap-1">
              <Clock aria-hidden /> {clock(booking.starts_at)}
            </span>
            <span className="flex items-center gap-1">
              <Users aria-hidden /> {t("{guestCount} guests", { guestCount: booking.guests })}
            </span>
            {booking.table && <span>{tableOf(booking.table)}</span>}
          </p>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${state.look}`}>{state.name}</span>
      </div>
      {booking.note && <p className="rounded-lg bg-secondary/40 px-2.5 py-1.5 text-xs text-muted-foreground">{booking.note}</p>}
      {(booking.phone || booking.email) && (
        <p className="text-xs break-all text-muted-foreground">{[booking.phone, booking.email].filter(Boolean).join(" · ")}</p>
      )}
      {onOpen && (
        <Button size="small" className="self-start" onClick={onOpen}>
          {t("Open details")}
        </Button>
      )}
    </li>
  );
}
