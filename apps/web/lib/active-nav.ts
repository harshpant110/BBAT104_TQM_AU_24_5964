/** The most specific menu address the page is under, so /reservations/calendar does not also light up /reservations. */
export function activeHref(pathname: string | null | undefined, hrefs: string[]): string | undefined {
  if (!pathname) return undefined;
  return hrefs
    .filter((href) => pathname === href || pathname.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];
}
