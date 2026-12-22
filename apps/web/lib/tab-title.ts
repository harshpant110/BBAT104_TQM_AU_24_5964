// Centralized browser tab title mapping.
// Format:
//   - Authenticated staff tab: "<Role> | <Page>"
//   - Unauthenticated / public page: "<Page>"
// Never emits generic product/brand names ("RestroFlow", "OrderRestro",
// restaurant names) or raw IDs, tokens, or query strings.

const ROLE_LABELS: Record<string, string> = {
  OWNER: "Owner",
  RESTAURANT_MANAGER: "Manager",
  CASHIER: "Cashier",
  WAITER: "Waiter",
  CHEF: "Chef",
  KITCHEN_STAFF: "Kitchen Staff",
  DELIVERY_DRIVER: "Rider",
  RIDER: "Rider",
};

// Ordered most-specific prefix first so nested routes resolve cleanly without
// leaking UUIDs, tokens, or raw slugs.
const ROUTE_TITLES: ReadonlyArray<readonly [string, string]> = [
  // Settings sub-pages
  ["/settings/payment-gateways", "Payment Gateways"],
  ["/settings/customer-experience", "Customer Experience"],
  ["/settings/customer-screen", "Customer Display Settings"],
  ["/settings/audit-log", "Audit Log"],
  ["/settings/api-keys", "API Keys"],
  ["/settings/webhooks", "Webhooks"],
  ["/settings/integrations", "Integrations"],
  ["/settings/verifactu", "VERI*FACTU"],
  ["/settings/security", "Security"],
  ["/settings/printing", "Printing"],
  ["/settings/devices", "Devices"],
  ["/settings/finance", "Finance Settings"],
  ["/settings/backup", "Backups"],
  ["/settings/staff", "Staff Settings"],
  ["/settings/roles", "Roles"],
  ["/settings/tax", "Tax & GST Settings"],
  ["/settings/sync", "Sync"],
  ["/settings/buzzers", "Buzzers"],
  ["/settings/updates", "Updates"],
  ["/settings/advanced", "Advanced Settings"],
  ["/settings", "Settings"],

  // Inventory sub-pages
  ["/inventory/manufacturing-reports", "Production Reports"],
  ["/inventory/purchase-orders", "Purchase Orders"],
  ["/inventory/purchase-returns", "Purchase Returns"],
  ["/inventory/yield-analysis", "Yield Analysis"],
  ["/inventory/shopping-list", "Shopping List"],
  ["/inventory/stock-report", "Stock Report"],
  ["/inventory/stock-take", "Stock Take"],
  ["/inventory/procurement", "Procurement"],
  ["/inventory/production", "Production"],
  ["/inventory/suppliers", "Suppliers"],
  ["/inventory/transfers", "Stock Transfers"],
  ["/inventory/journal", "Stock Journal"],
  ["/inventory/recipes", "Production BOMs"],
  ["/inventory/areas", "Storage Areas"],
  ["/inventory/waste", "Waste Log"],
  ["/inventory", "Inventory"],

  // Tables & customers sub-pages
  ["/tables/cards", "Table QR Cards"],
  ["/tables/live", "Live Tables"],
  ["/tables/nfc", "Table NFC"],
  ["/tables", "Tables"],
  ["/customers/dues", "Customer Dues"],
  ["/customers", "Customers"],

  // Public / guest routes
  ["/account/forgot", "Reset Password"],
  ["/account/reset", "Reset Password"],
  ["/account/register", "Create Account"],
  ["/account/orders", "Your Order"],
  ["/account/login", "Sign In"],
  ["/account", "Your Account"],
  ["/our-menu", "Our Menu"],
  ["/about", "About"],
  ["/contact", "Contact"],
  ["/order-online", "Order Online"],
  ["/reservations/cancel", "Cancel Reservation"],
  ["/takeaway/status", "Takeaway Order"],
  ["/customer-display", "Customer Display"],
  ["/pay/return", "Payment Status"],
  ["/docs/compliance-india", "India Compliance"],
  ["/docs/accessibility", "Accessibility"],
  ["/docs/api", "API & MCP Docs"],
  ["/docs", "Documentation"],
  ["/takeaway", "Takeaway"],
  ["/login", "Login"],
  ["/signup", "Sign Up"],
  ["/demo", "Demo"],
  ["/book", "Reservations"],
  ["/order", "Menu"],
  ["/bill", "Bill"],
  ["/track", "Track Delivery"],
  ["/t", "Table Menu"],

  // Primary staff routes
  ["/reservations/calendar", "Reservation Calendar"],
  ["/my-deliveries", "My Deliveries"],
  ["/reservations", "Reservations"],
  ["/accounting", "Accounting"],
  ["/attendance", "Attendance"],
  ["/allergens", "Allergen Management"],
  ["/dashboard", "Dashboard"],
  ["/marketing", "Marketing"],
  ["/operations", "Operations"],
  ["/workspace", "Home"],
  ["/delivery", "Delivery"],
  ["/ratings", "Ratings"],
  ["/recipes", "Recipes"],
  ["/reports", "Reports"],
  ["/simulator", "Device Simulator"],
  ["/website", "Website"],
  ["/orders", "Orders"],
  ["/menu", "Menu"],
  ["/team", "Team"],
  ["/kds", "Kitchen Display"],
  ["/pos", "Billing"],
  ["/dine-in", "Dine-in Ordering"],
  ["/ask", "Assistant"],
];

function normalizePath(rawPath: string): string {
  const withoutQuery = rawPath.split("?")[0]?.split("#")[0] ?? "/";
  if (!withoutQuery || withoutQuery === "/") return "/";
  return withoutQuery.length > 1 && withoutQuery.endsWith("/")
    ? withoutQuery.slice(0, -1)
    : withoutQuery;
}

export function roleTitleLabel(roleName?: string | null): string | null {
  if (!roleName) return null;
  const trimmed = roleName.trim();
  if (!trimmed) return null;
  const mapped = ROLE_LABELS[trimmed.toUpperCase()];
  if (mapped) return mapped;
  return trimmed
    .toLowerCase()
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(" ");
}

export function pageTitleForPath(rawPath: string, authenticated = false): string {
  const path = normalizePath(rawPath);
  if (path === "/") return authenticated ? "Dashboard" : "Home";
  for (const [prefix, label] of ROUTE_TITLES) {
    if (path === prefix || path.startsWith(`${prefix}/`)) {
      return label;
    }
  }
  return "Dashboard";
}

export function formatTabTitle(rawPath: string, roleName?: string | null): string {
  const role = roleTitleLabel(roleName);
  const page = pageTitleForPath(rawPath, Boolean(role));
  return role ? `${role} | ${page}` : page;
}
