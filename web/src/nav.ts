import {
  BarChart3,
  BookOpen,
  CalendarClock,
  CalendarDays,
  ChefHat,
  ClipboardList,
  Clock,
  ConciergeBell,
  Globe,
  House,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  type LucideIcon,
  Megaphone,
  Package,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Users,
  UsersRound,
  UtensilsCrossed,
  Wrench,
} from "lucide-react";
import type { Me } from "./api";
import { useMe } from "./session";
import { t } from "./words";

/** `needs`: any one of these permissions shows it; without, everybody sees it. The server checks every call by itself. */
export type NavItem = { to: string; name: string; icon: LucideIcon; needs?: string };

export const NAV: NavItem[] = [
  { to: "/workspace", name: t("Home"), icon: House },
  { to: "/dashboard", name: t("Dashboard"), icon: LayoutDashboard, needs: "see_sales" },
  { to: "/pos", name: t("Point of Sale"), icon: ShoppingCart, needs: "take_orders" },
  { to: "/dine-in", name: t("Dine-in Ordering"), icon: ConciergeBell, needs: "take_orders" },
  { to: "/orders", name: t("Orders"), icon: ClipboardList, needs: "take_orders" },
  { to: "/tables", name: t("Tables"), icon: LayoutGrid, needs: "watch_service take_orders manage_tables" },
  { to: "/reservations", name: t("Reservations"), icon: CalendarClock, needs: "manage_bookings" },
  { to: "/reservations/calendar", name: t("Reservation calendar"), icon: CalendarDays },
  { to: "/allergens", name: t("Allergen management"), icon: ShieldCheck, needs: "declare_allergens confirm_allergens edit_restaurant" },
  { to: "/menu", name: t("Menu"), icon: UtensilsCrossed, needs: "manage_menu take_orders take_payments see_sales" },
  { to: "/kds", name: t("Kitchen Display"), icon: ChefHat, needs: "work_kitchen" },
  { to: "/customers", name: t("Customers"), icon: UsersRound, needs: "see_customers" },
  { to: "/inventory", name: t("Inventory"), icon: Package, needs: "manage_stock" },
  { to: "/recipes", name: t("Recipes"), icon: BookOpen, needs: "see_stock" },
  { to: "/team", name: t("Team"), icon: Users, needs: "manage_team" },
  { to: "/accounting", name: t("Accounting"), icon: Landmark, needs: "record_expenses see_profit" },
  { to: "/reports", name: t("Reports"), icon: BarChart3, needs: "see_sales" },
  { to: "/marketing", name: t("Marketing"), icon: Megaphone, needs: "manage_offers" },
  { to: "/operations", name: t("Operations"), icon: Wrench, needs: "keep_papers" },
  { to: "/attendance", name: t("Attendance"), icon: Clock },
  { to: "/website", name: t("Restaurant website"), icon: Globe, needs: "edit_website" },
  { to: "/settings", name: t("Settings"), icon: Settings, needs: "edit_restaurant" },
];
export const may = (me: Me, needs?: string) => !needs || needs.split(" ").some((code) => me.permissions.includes(code));
export const useMay = () => {
  const me = useMe();
  return (needs: string) => may(me, needs);
};

const under = (path: string, to: string) => path === to || path.startsWith(`${to}/`);
/** The most exact entry a page is under: the calendar does not light up the reservations as well. */
export const placeIn = (path: string, items: NavItem[]) =>
  items.filter((item) => under(path.split(/[?#]/)[0]!, item.to)).sort((a, b) => b.to.length - a.to.length)[0];

/** Where things were before: old links, messages on phones and codes on paper still lead to the right page. */
const MOVED: [string, string][] = [
  ["/today", "/workspace"],
  ["/approvals", "/workspace"],
  ["/tills", "/workspace"],
  ["/till", "/workspace"],
  ["/requests", "/workspace"],
  ["/billing", "/orders"],
  ["/bills", "/orders/bills"],
  ["/guest-orders", "/orders"],
  ["/quick", "/dine-in"],
  ["/online-payments", "/orders/online"],
  ["/kitchen-today", "/workspace"],
  ["/kitchen-report", "/reports"],
  ["/kitchen", "/kds"],
  ["/sold-out", "/kds"],
  ["/bookings", "/reservations"],
  ["/menu-card", "/menu"],
  ["/owed", "/customers/dues"],
  ["/feedback", "/customers/ratings"],
  ["/stock-log", "/inventory/journal"],
  ["/stock-reports", "/inventory/stock-report"],
  ["/stock", "/inventory"],
  ["/wanted", "/inventory/procurement"],
  ["/buying", "/inventory/purchase-orders"],
  ["/expenses", "/accounting"],
  ["/petty-cash", "/accounting?tab=box"],
  ["/profit", "/accounting?tab=profit"],
  ["/budgets", "/accounting?tab=budgets"],
  ["/bank", "/accounting?tab=bank"],
  ["/days", "/accounting?tab=close"],
  ["/shifts", "/team?tab=schedule"],
  ["/staff-times", "/team?tab=leave"],
  ["/wages", "/team?tab=payroll"],
  ["/my-work", "/attendance"],
  ["/gift-cards", "/marketing"],
  ["/vouchers", "/marketing"],
  ["/letters", "/marketing?tab=campaigns"],
  ["/points", "/marketing"],
  ["/equipment", "/operations"],
  ["/documents", "/operations?tab=documents"],
  ["/qr", "/tables/cards"],
  ["/table-tags", "/tables/nfc"],
  ["/phones", "/settings/devices"],
  ["/printers", "/settings/printing"],
  ["/customer-screens", "/settings/customer-screen"],
  ["/kiosk", "/settings/customer-experience"],
  ["/online", "/settings/customer-experience"],
  ["/buzzers", "/settings/buzzers"],
  ["/service", "/settings/finance"],
  ["/money-rules", "/settings/finance"],
  ["/payment-provider", "/settings/payment-gateways"],
  ["/connections", "/settings/integrations"],
  ["/roles", "/settings/roles"],
  ["/restaurant", "/settings"],
  ["/backups", "/settings/backup"],
  ["/emergency", "/workspace"],
  ["/audit", "/settings/audit-log"],
];
/** The new address of an old one; anything else stays as it is. */
export function movedTo(path: string): string {
  const [from, to] = MOVED.find(([old]) => under(path, old)) ?? [];
  if (!from || !to) return path;
  const [page, tab] = to.split("?");
  return page + path.slice(from.length) + (tab ? `?${tab}` : "");
}
