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
