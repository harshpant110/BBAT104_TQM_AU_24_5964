// Route-level permission gate for the dashboard shell. Hiding a nav link is not
// an authorization boundary, so the layout also checks the URL the user opened.
// (The API enforces the same permissions; this keeps the UI from rendering
// pages that would only show errors.) Pure and dependency-free so it can be
// unit-tested with `node --test`.
import { permissionSatisfied } from "@nodedr-restaurant/types";

export interface GatedRoute {
  href: string;
  permission?: string;
}

/** Permission needed to open `pathname`, from the longest matching nav entry. */
export function requiredPermissionFor(pathname: string, routes: readonly GatedRoute[]): string | undefined {
  let best: GatedRoute | undefined;
  for (const r of routes) {
    if (pathname === r.href || pathname.startsWith(`${r.href}/`)) {
      if (!best || r.href.length > best.href.length) best = r;
    }
  }
  return best?.permission;
}

export function canOpen(pathname: string, held: readonly string[], routes: readonly GatedRoute[]): boolean {
  const needed = requiredPermissionFor(pathname, routes);
  return !needed || permissionSatisfied(held, needed);
}

/** Where to send someone who opened a page they cannot use (e.g. a waiter after login). */
export function firstAllowedHref(held: readonly string[], routes: readonly GatedRoute[]): string | undefined {
  return routes.find((r) => !r.permission || permissionSatisfied(held, r.permission))?.href;
}

/**
 * RestroFlow role-based landing page, decided by permissions (not role names):
 * the business or sales dashboard for those who may see it (Owner, Manager,
 * Cashier), the POS for order-takers (Waiter), the Kitchen Display for the
 * kitchen, otherwise the first screen the person may open.
 */
const LANDING_PREFERENCE = ["/dashboard", "/pos", "/kds", "/my-deliveries"] as const;

export function landingHref(held: readonly string[], routes: readonly GatedRoute[]): string | undefined {
  for (const href of LANDING_PREFERENCE) {
    const route = routes.find((r) => r.href === href);
    if (route && (!route.permission || permissionSatisfied(held, route.permission))) return href;
  }
  return firstAllowedHref(held, routes);
}
