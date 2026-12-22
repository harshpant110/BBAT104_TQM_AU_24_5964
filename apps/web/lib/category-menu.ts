// Category-grouped menu browsing, shared by the POS, table QR, takeaway and kiosk menus.
// Pure logic only; the DOM side lives in components/menu/category-menu.tsx.

export interface MenuSection<T> {
  id: string;
  name: string;
  items: T[];
}

/**
 * Groups a flat item list under the restaurant's categories, in the order the server gave them.
 * Categories without items are dropped. An item whose category is not in the list (still loading,
 * or just created on another till) keeps its own heading at the end, so no dish ever disappears.
 */
export function groupByCategory<T extends { categoryId: string; category: { id: string; name: string } }>(
  categories: readonly { id: string; name: string }[],
  items: readonly T[],
): MenuSection<T>[] {
  const sections = new Map<string, MenuSection<T>>(
    categories.map((c) => [c.id, { id: c.id, name: c.name, items: [] }]),
  );
  for (const item of items) {
    let section = sections.get(item.categoryId);
    if (!section) sections.set(item.categoryId, (section = { ...item.category, id: item.categoryId, items: [] }));
    section.items.push(item);
  }
  return [...sections.values()].filter((s) => s.items.length > 0);
}

/** Keeps matching items under their own headings; headings without a match disappear. */
export function filterSections<T>(sections: readonly MenuSection<T>[], matches: (item: T) => boolean): MenuSection<T>[] {
  return sections
    .map((s) => ({ id: s.id, name: s.name, items: s.items.filter(matches) }))
    .filter((s) => s.items.length > 0);
}

/** Swaps an entry with its neighbour; the ends stay put. */
export function moveBy(order: readonly string[], id: string, by: -1 | 1): string[] {
  const next = [...order];
  const from = next.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= next.length) return next;
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Guest search: the dish name or its description. An empty query matches everything. */
export function dishMatches(dish: { name: string; description?: string | null }, query: string): boolean {
  const needle = query.toLowerCase();
  return dish.name.toLowerCase().includes(needle) || !!dish.description?.toLowerCase().includes(needle);
}

/** What a guest can browse: matching dishes, without categories where every dish is paused right now. */
export function guestSections<T extends { id: string; name: string; description?: string | null }>(
  categories: readonly MenuSection<T>[],
  query: string,
  paused: { has(id: string): boolean },
): MenuSection<T>[] {
  return filterSections(
    categories.filter((c) => c.items.some((i) => !paused.has(i.id))),
    (i) => dishMatches(i, query),
  );
}

/**
 * The scroll position at which each section becomes the active one. `tops` are the positions that put
 * each heading right under the sticky bar. The last sections are often too short to ever get there, so
 * they share the distance left after the last reachable heading instead of being skipped.
 */
export function activationPoints(tops: readonly number[], maxScroll: number): number[] {
  const reachable = tops.filter((top) => top <= maxScroll).length;
  const base = reachable > 0 ? tops[reachable - 1] : 0;
  return tops.map((top, i) =>
    i < reachable ? top : base + ((maxScroll - base) * (i - reachable + 1)) / (tops.length - reachable),
  );
}

/** Index of the section being read at `scrollTop`; the first one until something else is reached. */
export function activeSectionIndex(tops: readonly number[], scrollTop: number, maxScroll: number): number {
  if (maxScroll <= 0) return 0;
  // Browsers round scroll positions, so a heading one pixel away counts as reached.
  return Math.max(0, activationPoints(tops, maxScroll).findLastIndex((point) => point <= scrollTop + 1));
}
