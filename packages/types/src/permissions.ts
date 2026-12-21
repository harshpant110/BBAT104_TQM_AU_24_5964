// Single source of truth for the granular permission list (spec: "Every
// permission should be individually configurable"). Backend seeds these as
// Permission rows; frontend uses the same keys to gate UI (buttons/routes).
// Extend this list as later-phase modules land — never hardcode a role
// check in business logic, always check a permission key.

export const PERMISSIONS = [
  { key: "sales.view", label: "View Sales", category: "Sales" },
  { key: "dashboard.sales.view", label: "View Dashboard Revenue & Sales Reports", category: "Sales" },
  { key: "orders.create", label: "Create Orders", category: "Orders" },
  { key: "orders.edit", label: "Edit Orders", category: "Orders" },
  { key: "orders.cancel", label: "Cancel Orders", category: "Orders" },
  { key: "orders.accept", label: "Accept / Decline Incoming Orders", category: "Orders" },
  { key: "discounts.apply", label: "Apply Discounts", category: "Orders" },
  { key: "discounts.unlimited", label: "Discount Above the Cashier Limit", category: "Orders" },
  { key: "refunds.process", label: "Process Refunds", category: "Orders" },
  { key: "orders.delete", label: "Delete Past Transactions (admin password)", category: "Orders" },
  { key: "bills.print", label: "Print Bills", category: "Orders" },
  // RestroFlow phase 4: taking money is separate from printing a bill, so a
  // waiter can print the bill for the guest while a cashier takes payment.
  { key: "payments.collect", label: "Take Payments (settle bills, record part payments)", category: "Orders" },
  { key: "orders.void", label: "Void Bills (mandatory reason; the record is kept)", category: "Orders" },
  { key: "refunds.approve", label: "Approve Refunds Above the Refund Limit", category: "Orders" },
  { key: "orders.cancel.approve", label: "Approve Cancellations Above the Cancellation Limit", category: "Orders" },
  { key: "tables.view", label: "View Floors & Tables (read-only)", category: "Tables" },
  { key: "tables.manage", label: "Manage Tables", category: "Tables" },
  { key: "menu.view", label: "View Menu (read-only)", category: "Menu" },
  { key: "menu.manage", label: "Manage Menu", category: "Menu" },
  { key: "allergens.view", label: "View Allergen Evidence", category: "Menu" },
  { key: "allergens.manage", label: "Manage Allergen Declarations", category: "Menu" },
  { key: "allergens.review", label: "Review Allergen Declarations", category: "Menu" },
  { key: "inventory.manage", label: "Manage Inventory", category: "Inventory" },
  { key: "reports.access", label: "Access Reports", category: "Reports" },
  { key: "users.manage", label: "Manage Users", category: "Admin" },
  { key: "reports.financial.view", label: "View Financial Reports", category: "Reports" },
  { key: "data.export", label: "Export Data", category: "Reports" },
  { key: "kds.manage", label: "Manage Kitchen Display", category: "Kitchen" },
  { key: "reservations.manage", label: "Manage Reservations", category: "Reservations" },
  { key: "settings.manage", label: "Manage Settings", category: "Admin" },
  { key: "customers.manage", label: "Manage Customers & Loyalty", category: "CRM" },
  { key: "audit_log.view", label: "View Audit Log", category: "Admin" },
  { key: "roles.manage", label: "Manage Roles", category: "Admin" },
  { key: "backup.manage", label: "Manage Backups", category: "Admin" },
  { key: "attendance.manage", label: "Manage Staff Attendance", category: "Staff" },
  { key: "delivery.manage", label: "Manage Deliveries", category: "Delivery" },
  { key: "delivery.rider", label: "Use the Rider App (own deliveries)", category: "Delivery" },
  { key: "staff.manage", label: "Manage Staff Schedules, Leave & Payroll", category: "Staff" },
  { key: "accounting.manage", label: "Manage Accounting", category: "Accounting" },
  { key: "expenses.submit", label: "Submit Expenses for Approval", category: "Accounting" },
  { key: "expenses.approve", label: "Approve or Reject Expenses", category: "Accounting" },
  { key: "pettycash.manage", label: "Keep the Petty Cash Box", category: "Accounting" },
  { key: "marketing.manage", label: "Manage Coupons, Promotions & Campaigns", category: "Marketing" },
  { key: "operations.manage", label: "Manage Equipment & Documents", category: "Operations" },
  { key: "system.update", label: "Manage App Updates", category: "Admin" },
  { key: "production.record", label: "Record Daily Production & Food Waste", category: "Inventory" },
  { key: "production.void", label: "Reverse Production & Approve Food Waste", category: "Inventory" },
  { key: "production.post", label: "Post Production Batches (drafting needs only Record)", category: "Inventory" },
  { key: "production.report", label: "View Manufacturing Reports", category: "Inventory" },
  { key: "production.quality", label: "Record Batch Quality Inspection Results", category: "Inventory" },
  { key: "journal.manage", label: "Manage the Stock Journal (all entry types, link menu items to stock)", category: "Inventory" },
  { key: "menu.price", label: "Change Menu Selling Prices from the Stock Journal", category: "Menu" },
  { key: "nfc.manage", label: "Manage NFC Table Tags & Table Ordering Mode", category: "Tables" },
  { key: "table.session", label: "Open & Close Table Sessions (guest ordering codes)", category: "Tables" },
  { key: "ratings.view", label: "View Customer Ratings", category: "CRM" },
  // RestroFlow (phase 2). Additive: every key above keeps its meaning.
  { key: "orders.view.all", label: "See Every Order (otherwise only own orders and assigned tables)", category: "Orders" },
  { key: "users.manage.managers", label: "Manage Accounts That Can Themselves Manage Staff (Managers)", category: "Admin" },
  { key: "payroll.manage", label: "Manage Pay Rates & Payroll", category: "Staff" },
  { key: "emergency.activate", label: "Activate Temporary Emergency Access (Owner)", category: "Admin" },
  { key: "website.manage", label: "Manage Website Content (story, opening hours, photos)", category: "Admin" },
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number]["key"];

// A "manage" permission always includes its read-only counterpart, so roles
// that predate the *.view keys (and custom roles) keep working unchanged.
export const PERMISSION_IMPLIES: Partial<Record<PermissionKey, PermissionKey[]>> = {
  "menu.manage": ["menu.view"],
  "allergens.manage": ["allergens.view"],
  "allergens.review": ["allergens.view"],
  // Accounting managers keep recording expenses directly, as before, and also run the petty cash box.
  "accounting.manage": ["expenses.submit", "expenses.approve", "pettycash.manage"],
  "tables.manage": ["tables.view"],
  // Whoever manages inventory may also record and reverse production.
  "inventory.manage": ["production.record", "production.void", "production.post", "production.report", "production.quality", "journal.manage"],
  // The Stock Journal manager runs every kind of journal entry, so it carries all the production permissions too.
  "journal.manage": ["production.record", "production.void", "production.post", "production.report", "production.quality"],
};

/** True when `held` satisfies `required`, directly or through PERMISSION_IMPLIES. */
export function permissionSatisfied(held: readonly string[], required: string): boolean {
  // A live DENY override is carried as `!key` by effectivePermissions(). It
  // wins over both direct grants and implied permissions.
  if (held.includes(`!${required}`)) return false;
  if (held.includes(required)) return true;
  return Object.entries(PERMISSION_IMPLIES).some(
    ([owner, implied]) => held.includes(owner) && (implied as string[]).includes(required),
  );
}

// Dashboard revenue/trends and the sales-total reports. Deliberately NOT
// implied by sales.view (RESTAURANT_MANAGER holds that one).
export const SALES_DASHBOARD_DEFAULT_ROLES = [
  "OWNER", "ADMINISTRATOR", "RESTAURANT_MANAGER", "ACCOUNTANT", "CASHIER",
] as const;

export const STAFF_ROLES = [
  "OWNER",
  "ADMINISTRATOR",
  "RESTAURANT_MANAGER",
  "CASHIER",
  "WAITER",
  "KITCHEN_STAFF",
  "CHEF",
  "BARTENDER",
  "DELIVERY_STAFF",
  "ACCOUNTANT",
  "INVENTORY_MANAGER",
  "STOCK_JOURNAL_MANAGER",
] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

// ---------------------------------------------------------------------------
// RestroFlow role structure
//
// Six staff roles are offered: Owner, Manager, Cashier, Waiter, Chef and
// Kitchen staff (Harsh, 2026-12-19). Customer and Dine-in guest are public,
// anonymous experiences, never staff accounts or roles. The other OrderRestro
// system roles are RETIRED: still created (so existing accounts and history
// keep working) but never offered or assignable. Role names are immutable
// identifiers; only their labels change.
// ---------------------------------------------------------------------------
export const ACTIVE_STAFF_ROLES = [
  "OWNER", "RESTAURANT_MANAGER", "CASHIER", "WAITER", "CHEF", "KITCHEN_STAFF",
] as const satisfies readonly StaffRole[];

export const RETIRED_STAFF_ROLES = STAFF_ROLES.filter(
  (r) => !(ACTIVE_STAFF_ROLES as readonly string[]).includes(r),
) as StaffRole[];

export function isActiveStaffRole(name: string): boolean {
  return (ACTIVE_STAFF_ROLES as readonly string[]).includes(name);
}

export const ROLE_LABELS: Record<StaffRole, string> = {
  OWNER: "Owner",
  RESTAURANT_MANAGER: "Manager",
  CASHIER: "Cashier",
  WAITER: "Waiter",
  CHEF: "Chef",
  KITCHEN_STAFF: "Kitchen staff",
  ADMINISTRATOR: "Administrator (retired)",
  BARTENDER: "Bartender (retired, use Kitchen staff)",
  DELIVERY_STAFF: "Delivery staff (retired)",
  ACCOUNTANT: "Accountant (retired, use Cashier)",
  INVENTORY_MANAGER: "Inventory manager (retired, use Manager)",
  STOCK_JOURNAL_MANAGER: "Stock journal manager (retired, use Manager)",
};

/** Bumped when the RestroFlow default grants change in a way existing restaurants must receive once. */
export const ROLE_PRESET_VERSION = 5;

/**
 * Where accounts on a retired role move (preset v2), following the merges
 * Harsh confirmed. DELIVERY_STAFF has no RestroFlow counterpart: those
 * accounts stay on their (retired, no longer assignable) role. CHEF is active
 * again since preset v4; v4 moves the accounts v2 took off Chef back to it.
 */
export const RETIRED_ROLE_SUCCESSOR: Partial<Record<StaffRole, StaffRole>> = {
  ADMINISTRATOR: "RESTAURANT_MANAGER",
  BARTENDER: "KITCHEN_STAFF",
  ACCOUNTANT: "CASHIER",
  INVENTORY_MANAGER: "RESTAURANT_MANAGER",
  STOCK_JOURNAL_MANAGER: "RESTAURANT_MANAGER",
};

/**
 * Permissions the Owner role can never lose, so a mistaken edit cannot remove
 * every route back into staff, roles and critical settings.
 */
export const OWNER_LOCKED_PERMISSIONS = [
  "roles.manage", "users.manage", "users.manage.managers", "settings.manage",
  "audit_log.view", "backup.manage", "emergency.activate",
] as const satisfies readonly PermissionKey[];

/**
 * Permissions only the Owner role may hold. They cannot be added to another
 * role or granted to a person through an override.
 */
export const OWNER_RESERVED_PERMISSIONS = [
  "roles.manage", "users.manage.managers", "settings.manage", "backup.manage",
  "system.update", "emergency.activate",
] as const satisfies readonly PermissionKey[];

/**
 * Owner emergency access: the only permissions an Owner can switch on for
 * themselves, temporarily, to cover a shift. Everyday operations only - never
 * staff, roles, security, settings, deletion or approval-limit permissions.
 */
export const EMERGENCY_ELIGIBLE_PERMISSIONS = [
  "orders.create", "orders.edit", "orders.accept", "orders.cancel", "orders.view.all",
  "bills.print", "payments.collect",
  "tables.view", "table.session", "reservations.manage", "kds.manage",
  "customers.manage",
] as const satisfies readonly PermissionKey[];

/** The only roles that may hold users.manage (create and manage staff accounts). */
export const STAFF_ACCOUNT_ROLES = ["OWNER", "RESTAURANT_MANAGER"] as const;

/** Permissions that make an account a staff manager; managing such an account needs users.manage.managers. */
export const MANAGER_TIER_PERMISSIONS = [
  "users.manage", "roles.manage", "users.manage.managers",
] as const satisfies readonly PermissionKey[];

export const EMERGENCY_MAX_MINUTES = 240;
export const EMERGENCY_MIN_MINUTES = 15;

// Default permission bundles per role - seeded on first boot, but every
// permission remains individually toggleable afterward (stored per-role in
// the DB, this is just the initial grant set).
//
// RestroFlow: the Owner is no longer granted every permission. The Owner
// oversees (business figures, finance, staff, roles, critical settings,
// audit) and does not run orders, billing or the kitchen; emergency access
// covers the exception. orders.delete is granted to no role: financial
// records are not deleted through the app.
const OWNER_DEFAULT: PermissionKey[] = [
  "sales.view", "dashboard.sales.view",
  "menu.view", "tables.view", "allergens.view",
  "reports.access", "reports.financial.view", "data.export", "production.report", "ratings.view",
  "users.manage", "users.manage.managers", "roles.manage", "staff.manage", "payroll.manage",
  "attendance.manage", "settings.manage", "audit_log.view", "backup.manage", "system.update",
  "accounting.manage", "expenses.approve", "emergency.activate", "website.manage",
  // Sensitive approvals (phase 4): voiding a bill, and approving refunds or
  // cancellations above the limits the Owner sets.
  "orders.void", "refunds.approve", "orders.cancel.approve",
];

// Billing, payments, part payments, refunds (up to the refund limit),
// discounts (up to the discount cap) and receipts. No business dashboard or
// sales reports: the till summary shows what the cashier collected.
const CASHIER_DEFAULT: PermissionKey[] = [
  "table.session", "orders.create", "orders.edit", "orders.accept", "orders.view.all",
  "bills.print", "payments.collect", "discounts.apply", "refunds.process",
  "sales.view", "customers.manage",
  "menu.view", "tables.view", "expenses.submit", "pettycash.manage",
];

// Waiters read the menu and floor plan and run their own orders; they cannot
// edit either, see other waiters' orders, or see revenue. They print the bill
// for the guest (bills.print) but do not take payment (no payments.collect).
const WAITER_DEFAULT: PermissionKey[] = [
  "table.session", "orders.create", "orders.edit", "orders.accept", "tables.view", "menu.view", "bills.print",
];

// Cooks, prep and bar staff. No prices, customers, payments or finance.
const KITCHEN_DEFAULT: PermissionKey[] = [
  "kds.manage", "orders.accept",
  "production.record", "production.post", "production.quality",
];

// Head of the kitchen: everything Kitchen staff does, plus keeping the
// allergen declarations of dishes and recipes up to date. Drafting a
// declaration never verifies it (only RESTAURANT_MANAGER holds allergens.review).
const CHEF_DEFAULT: PermissionKey[] = [...KITCHEN_DEFAULT, "allergens.manage"];

// Day-to-day operations, inventory, staff (Cashier/Waiter/Kitchen accounts
// only), approvals, cash closing, expenses and operational reports. No P&L,
// ledger, bank, budgets or payroll (reports.financial.view / payroll.manage),
// roles or critical settings. Holds everything the team roles hold, so a Manager
// can create and manage their accounts.
const MANAGER_DEFAULT: PermissionKey[] = [
  "sales.view", "dashboard.sales.view", "orders.create", "orders.edit", "orders.cancel", "orders.accept",
  "orders.view.all", "discounts.apply", "discounts.unlimited", "bills.print", "payments.collect", "tables.manage", "tables.view",
  "menu.manage", "menu.view", "menu.price", "inventory.manage", "reports.access", "kds.manage",
  "reservations.manage", "customers.manage", "refunds.process",
  "orders.void", "refunds.approve", "orders.cancel.approve",
  "attendance.manage", "staff.manage", "users.manage", "accounting.manage", "expenses.submit", "expenses.approve",
  "pettycash.manage",
  "marketing.manage", "operations.manage", "table.session", "ratings.view", "nfc.manage",
  "allergens.view", "allergens.manage", "allergens.review", "website.manage",
];

const ALL_KEYS = PERMISSIONS.map((p) => p.key);
const withoutDelete = ALL_KEYS.filter((k) => k !== "orders.delete");

export const DEFAULT_ROLE_PERMISSIONS: Record<StaffRole, PermissionKey[]> = {
  OWNER: OWNER_DEFAULT,
  RESTAURANT_MANAGER: MANAGER_DEFAULT,
  CASHIER: CASHIER_DEFAULT,
  WAITER: WAITER_DEFAULT,
  KITCHEN_STAFF: KITCHEN_DEFAULT,
  CHEF: CHEF_DEFAULT,
  // Retired roles keep their OrderRestro grants so existing accounts behave
  // exactly as before; they are not offered for new assignments.
  ADMINISTRATOR: withoutDelete.filter(
    (k) => !(OWNER_RESERVED_PERMISSIONS as readonly string[]).includes(k),
  ),
  BARTENDER: ["orders.create", "orders.accept", "kds.manage", "menu.view", "tables.view"],
  DELIVERY_STAFF: ["orders.edit", "delivery.manage", "delivery.rider"],
  ACCOUNTANT: ["sales.view", "dashboard.sales.view", "reports.access", "reports.financial.view", "data.export", "accounting.manage"],
  INVENTORY_MANAGER: ["inventory.manage", "reports.access"],
  // Runs the Stock Journal (production, transfers, waste, corrections, quality, reversals) and can see the menu,
  // but not suppliers, purchasing, recipes or other inventory settings.
  STOCK_JOURNAL_MANAGER: ["journal.manage", "menu.view"],
};
