// RestroFlow Phase 5: which home workspace a signed-in person gets, decided by
// the permissions they hold (never by role name), so a custom role lands on
// the workspace that matches what it can actually do. Each panel on a
// workspace is still gated by its own permission, and the API enforces the
// same permissions. Pure and dependency-light so it can be unit-tested.
import { permissionSatisfied } from "@nodedr-restaurant/types";

export type WorkspaceKind = "owner" | "manager" | "cashier" | "waiter" | "kitchen" | "basic";

/** Checked in order; the first match wins. */
const SIGNATURES: readonly [WorkspaceKind, string][] = [
  ["owner", "reports.financial.view"],
  ["manager", "reports.access"],
  ["cashier", "payments.collect"],
  ["waiter", "orders.create"],
  ["kitchen", "kds.manage"],
];

export function chooseWorkspace(held: readonly string[]): WorkspaceKind {
  for (const [kind, permission] of SIGNATURES) {
    if (permissionSatisfied(held, permission)) return kind;
  }
  return "basic";
}

export const WORKSPACE_HREF = "/workspace";
