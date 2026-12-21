import { minutesOfDay, type OpeningPeriod } from '@nodedr-restaurant/types';

export interface SpecialDay {
  date: string; // YYYY-MM-DD in the restaurant's timezone
  closed: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

/** Local date, weekday and minute of `now` in `timeZone`. */
export function localClock(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    dayOfWeek: days.indexOf(get('weekday')),
    minute: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

export interface ClosureRange {
  startsOn: string; // YYYY-MM-DD, inclusive
  endsOn: string; // YYYY-MM-DD, inclusive
}

function previousDate(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Within [opens, closes) on its own day; a past-midnight period also counts the early hours of the next day. */
function inPeriod(
  minute: number,
  opensAt: string,
  closesAt: string,
  part: 'same-day' | 'spill-over',
): boolean {
  const o = minutesOfDay(opensAt);
  const c = minutesOfDay(closesAt);
  if (part === 'same-day')
    return c > o ? minute >= o && minute < c : minute >= o;
  return c < o && minute < c;
}

/**
 * Whether the restaurant is open at `now`, in the restaurant's own timezone.
 *  - A temporary closure covering today's local date closes the whole day,
 *    including the early hours that last night's late period would reach.
 *  - Special hours for a date replace the weekly hours for that date.
 *  - A weekday with no periods is a weekly day off.
 *  - Periods are [opens, closes): open at the opening minute, closed at the
 *    closing minute; a period whose closing time is earlier than its opening
 *    time runs past midnight into the next day.
 * Returns null when no hours have been set at all, so the website shows
 * nothing rather than a wrong "closed".
 */
export function isOpenAt(
  now: Date,
  timeZone: string,
  weekly: OpeningPeriod[],
  special: SpecialDay[],
  closures: ClosureRange[] = [],
): boolean | null {
  const { date, dayOfWeek, minute } = localClock(now, timeZone);
  if (closures.some((c) => c.startsOn <= date && date <= c.endsOn))
    return false;
  if (!weekly.length && !special.length) return null;
  const yesterday = previousDate(date);
  const specialFor = (d: string) => special.find((s) => s.date === d);
  const periodsFor = (d: string, dow: number) => {
    const s = specialFor(d);
    if (s) {
      return s.closed || !s.opensAt || !s.closesAt
        ? []
        : [{ opensAt: s.opensAt, closesAt: s.closesAt }];
    }
    return weekly.filter((p) => p.dayOfWeek === dow);
  };
  if (
    periodsFor(date, dayOfWeek).some((p) =>
      inPeriod(minute, p.opensAt, p.closesAt, 'same-day'),
    )
  ) {
    return true;
  }
  return periodsFor(yesterday, (dayOfWeek + 6) % 7).some((p) =>
    inPeriod(minute, p.opensAt, p.closesAt, 'spill-over'),
  );
}
