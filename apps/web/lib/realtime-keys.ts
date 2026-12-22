// Which TanStack Query caches a realtime push must refresh. Order and table
// events refresh the "orders" family too (open bill per table, bill detail,
// orders list): without that, a second terminal that changed a bill left the
// first terminal showing a stale or missing order for the table.
export function realtimeInvalidations(event: string, branchId: string): string[][] {
  switch (event) {
    case "menu.updated":
      return [["menu", "items", branchId], ["menu", "categories", branchId], ["menu", "kitchen"], ["inventory", "dish-recipes", branchId]];
    case "kot.created":
    case "kot.updated":
      return [["kds"], ["dashboard"], ["orders"], ["inventory"]];
    case "kot.reprinted":
      return [["kds"], ["orders"]];
    case "table.updated":
    case "table.layout.updated":
      return [["floors", branchId], ["orders"]];
    case "order.created":
    case "order.updated":
    case "order.deleted":
      // ["kds"]: incoming orders waiting to be accepted, and tickets that a
      // cancel/decline/payment changed, live on the kitchen screen too.
      // ["inventory"]: served/checkout deductions; ["reports"]: payment/revenue updates.
      return [["dashboard"], ["floors", branchId], ["orders"], ["kds"], ["deliveries"], ["rider"], ["table-overview"], ["inventory"], ["reports"]];
    case "approval.requested":
    case "approval.decided":
      return [["approval-requests"], ["orders"], ["dashboard"]];
    case "inventory.updated":
      return [["inventory"], ["ingredients"], ["dashboard"]];
    case "table.request":
      // A guest pressed "call waiter" or "request bill" on the table QR page.
      return [["table-requests"], ["table-overview"]];
    case "rider.assigned":
    case "rider.unassigned":
      return [["rider"], ["deliveries"]];
    case "reservation.created":
    case "reservation.updated":
      return [["reservations", branchId], ["dashboard"]];
    default:
      return [];
  }
}

export const REALTIME_EVENTS = [
  "menu.updated",
  "kot.created",
  "kot.updated",
  "kot.reprinted",
  "table.updated",
  "table.layout.updated",
  "order.created",
  "order.updated",
  "order.deleted",
  "approval.requested",
  "approval.decided",
  "inventory.updated",
  "reservation.created",
  "reservation.updated",
  "table.request",
  "rider.assigned",
  "rider.unassigned",
] as const;
