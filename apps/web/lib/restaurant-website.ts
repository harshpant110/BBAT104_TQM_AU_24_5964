// Pure helpers behind the public restaurant website (components/website).
// Kept free of React so they can be tested with node --test.
import type { OpeningPeriod, PublicPhoto, PublicRestaurant } from "@nodedr-restaurant/types";

/** Monday first, Sunday last (dayOfWeek: 0 = Sunday). */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

/** Today's date (YYYY-MM-DD) in the restaurant's own timezone. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** The temporary closure running today, if any (inclusive dates). */
export function currentClosure(closures: PublicRestaurant["closures"], today: string) {
  return closures.find((c) => c.startsOn <= today && today <= c.endsOn) ?? null;
}

/** Closures that have not started yet, soonest first. */
export function upcomingClosures(closures: PublicRestaurant["closures"], today: string) {
  return closures.filter((c) => c.startsOn > today).sort((a, b) => a.startsOn.localeCompare(b.startsOn));
}

/** One row per weekday, Monday first; an empty list means the restaurant is closed that day. */
export function weeklyRows(hours: OpeningPeriod[]): { dayOfWeek: number; periods: string[] }[] {
  return WEEK_ORDER.map((d) => ({
    dayOfWeek: d,
    periods: hours
      .filter((p) => p.dayOfWeek === d)
      .sort((a, b) => a.opensAt.localeCompare(b.opensAt))
      .map((p) => `${p.opensAt}–${p.closesAt}`),
  }));
}

/** Whether there is anything to show in the opening-hours block. */
export function hasHours(r: Pick<PublicRestaurant, "openingHours" | "specialHours" | "closures">): boolean {
  return r.openingHours.length > 0 || r.specialHours.length > 0 || r.closures.length > 0;
}

/** Grids use the small copy when there is one. */
export function gridSrc(p: Pick<PublicPhoto, "url" | "thumbnailUrl">): string {
  return p.thumbnailUrl ?? p.url;
}

export function addressLines(r: Pick<PublicRestaurant, "address">): string[] {
  const a = r.address;
  const cityLine = [a.postalCode, a.city].filter(Boolean).join(" ");
  return [a.line1, a.line2, [cityLine, a.region].filter(Boolean).join(", "), a.country].filter((x): x is string => !!x);
}

/** A Google Maps directions link from the map position, else from the address; null when neither is set. */
export function directionsUrl(r: Pick<PublicRestaurant, "address" | "location">): string | null {
  const q = r.location ? `${r.location.latitude},${r.location.longitude}` : addressLines(r).join(", ");
  return q ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q)}` : null;
}

/** "tel:" link with only the characters a dialler understands. */
export function telHref(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d+]/g, "");
  return digits ? `tel:${digits}` : null;
}

/** Where to go after signing in: only a page of this website, never an address someone put in the link. */
export function safeNext(next: string | null | undefined): string {
  return next && /^\/(?![/\\])[^\s\\]*$/.test(next) ? next : "/account";
}

/** A few dishes to show on the front page: those with a photo, one per category in the menu's own order, then more. */
export function pickDishes<T extends { imageUrl: string | null }>(categories: readonly { items: readonly T[] }[], count: number): T[] {
  const rows = categories.map((c) => c.items.filter((i) => i.imageUrl));
  const picked: T[] = [];
  for (let round = 0; picked.length < count && rows.some((r) => r.length > round); round++)
    for (const row of rows) if (row[round] && picked.length < count) picked.push(row[round]);
  return picked;
}

/** Today's opening times ("12:00–23:00"), a special date first; null when nothing is published for today. */
export function hoursToday(r: Pick<PublicRestaurant, "openingHours" | "specialHours" | "closures">, today: string): string | null {
  if (currentClosure(r.closures, today)) return null;
  const special = r.specialHours.find((s) => s.date === today);
  if (special) return special.closed || !special.opensAt || !special.closesAt ? null : `${special.opensAt}–${special.closesAt}`;
  const day = new Date(`${today}T00:00:00Z`).getUTCDay();
  return weeklyRows(r.openingHours).find((w) => w.dayOfWeek === day)?.periods.join(", ") || null;
}
