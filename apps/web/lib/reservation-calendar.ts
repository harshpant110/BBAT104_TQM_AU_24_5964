// Pure date & monthly grid helpers for the read-only Reservation Calendar.
// Uses explicit YYYY-MM / YYYY-MM-DD strings so browser timezones can never
// shift a reservation across midnight boundaries.

export interface CalendarCell {
  date: string;
  dayNumber: number;
  inMonth: boolean;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function currentMonthInZone(timeZone: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
    }).format(now);
  } catch {
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  }
}

export function currentDayInZone(timeZone: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function shiftMonth(month: string, delta: number): string {
  if (!MONTH_RE.test(month)) return month;
  const [y, m] = month.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function formatMonthHeading(month: string, locale?: string): string {
  if (!MONTH_RE.test(month)) return month;
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatCalendarDayHeading(date: string, locale?: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Sun–Sat monthly grid containing every date in `month` (35 or 42 cells). */
export function monthGridDays(month: string): CalendarCell[] {
  if (!MONTH_RE.test(month)) return [];
  const [year, mon] = month.split("-").map(Number);
  const firstDow = new Date(Date.UTC(year, mon - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;

  const cells: CalendarCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const dt = new Date(Date.UTC(year, mon - 1, 1 - firstDow + i));
    const date = dt.toISOString().slice(0, 10);
    cells.push({
      date,
      dayNumber: dt.getUTCDate(),
      inMonth: date.startsWith(`${month}-`),
    });
  }
  return cells;
}

export function filterReservationsForDate<T extends { localDate: string }>(
  reservations: readonly T[],
  date: string,
): T[] {
  return reservations.filter((r) => r.localDate === date);
}
