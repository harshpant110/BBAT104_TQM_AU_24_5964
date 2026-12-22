import {
  BookOpen,
  CalendarClock,
  CalendarDays,
  Clock,
  ConciergeBell,
  Bike,
  Truck,
  Users,
  Landmark,
  BarChart3,
  Megaphone,
  Wrench,
  ChefHat,
  Globe,
  House,
  LayoutDashboard,
  ClipboardList,
  LayoutGrid,
  Package,
  Settings,
  ShoppingCart,
  UsersRound,
  UtensilsCrossed,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  labelKey: string;
  href: string;
  icon: LucideIcon;
  permission?: string;
  /** Visible when the user holds any one of these permissions. */
  permissionsAny?: string[];
  /** Gates a sub-page by URL without adding a menu entry (reached from a workspace link). */
  hidden?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  // RestroFlow Phase 5: each role's home. No permission of its own: the page
  // shows only the panels the person's permissions allow.
  { labelKey: "Home", href: "/workspace", icon: House },
  { labelKey: "nav.dashboard", href: "/dashboard", icon: LayoutDashboard, permission: "dashboard.sales.view" },
  { labelKey: "nav.pos", href: "/pos", icon: ShoppingCart, permission: "orders.create" },
  { labelKey: "Dine-in Ordering", href: "/dine-in", icon: ConciergeBell, permission: "orders.create" },
  { labelKey: "nav.orders", href: "/orders", icon: ClipboardList, permission: "orders.create" },
  { labelKey: "nav.tables", href: "/tables", icon: LayoutGrid, permission: "tables.view" },
  {
    labelKey: "nav.reservations",
    href: "/reservations",
    icon: CalendarClock,
    permission: "reservations.manage",
  },
  {
    labelKey: "Reservation calendar",
    href: "/reservations/calendar",
    icon: CalendarDays,
  },
  { labelKey: "Allergen management", href: "/allergens", icon: ShieldCheck, permission: "allergens.view" },
  { labelKey: "nav.menu", href: "/menu", icon: UtensilsCrossed, permission: "menu.view" },
  { labelKey: "nav.kds", href: "/kds", icon: ChefHat, permission: "kds.manage" },
  { labelKey: "nav.customers", href: "/customers", icon: UsersRound, permission: "customers.manage" },
  { labelKey: "nav.inventory", href: "/inventory", icon: Package, permission: "journal.manage" },
  // RestroFlow Phase 5: the kitchen logs waste (production.record) without the rest of Inventory.
  { labelKey: "Log waste", href: "/inventory/waste", icon: Package, permission: "production.record", hidden: true },
  // Dish recipes for Chef, Kitchen staff, Manager and Owner (editing stays gated by inventory.manage; purchase costs gated by reports.financial.view).
  {
    labelKey: "Recipes",
    href: "/recipes",
    icon: BookOpen,
    permissionsAny: ["inventory.manage", "kds.manage", "allergens.manage", "reports.access"],
  },
  { labelKey: "nav.myDeliveries", href: "/my-deliveries", icon: Bike, permission: "delivery.rider" },
  { labelKey: "nav.delivery", href: "/delivery", icon: Truck, permission: "delivery.manage" },
  { labelKey: "nav.team", href: "/team", icon: Users, permission: "staff.manage" },
  { labelKey: "nav.accounting", href: "/accounting", icon: Landmark, permission: "expenses.submit" },
  { labelKey: "nav.reports", href: "/reports", icon: BarChart3, permission: "reports.access" },
  { labelKey: "nav.marketing", href: "/marketing", icon: Megaphone, permission: "marketing.manage" },
  { labelKey: "nav.operations", href: "/operations", icon: Wrench, permission: "operations.manage" },
  { labelKey: "nav.attendance", href: "/attendance", icon: Clock },
  { labelKey: "Restaurant website", href: "/website", icon: Globe, permission: "website.manage" },
  { labelKey: "nav.settings", href: "/settings", icon: Settings, permission: "settings.manage" },
];

export interface NavGroup {
  id: string;
  labelKey: string;
  icon: LucideIcon;
  hrefs: string[];
}

/** Sidebar sections. Dashboard stays on top by itself; each group opens and closes from its heading. */
export const NAV_GROUPS: NavGroup[] = [
  { id: "sales", labelKey: "nav.group.sales", icon: ShoppingCart, hrefs: ["/pos", "/dine-in", "/orders", "/tables", "/reservations", "/reservations/calendar"] },
  { id: "kitchen", labelKey: "nav.group.kitchen", icon: ChefHat, hrefs: ["/menu", "/recipes", "/kds", "/inventory"] },
  { id: "food-safety", labelKey: "Food safety", icon: ShieldCheck, hrefs: ["/allergens"] },
  { id: "people", labelKey: "nav.group.people", icon: UsersRound, hrefs: ["/customers", "/delivery", "/my-deliveries"] },
  { id: "business", labelKey: "nav.group.business", icon: Landmark, hrefs: ["/accounting", "/reports", "/marketing"] },
  { id: "admin", labelKey: "nav.group.admin", icon: Settings, hrefs: ["/team", "/attendance", "/operations", "/website", "/settings"] },
];
