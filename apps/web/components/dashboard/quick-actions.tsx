import { CalendarPlus, ChefHat, LayoutGrid, Plus, UtensilsCrossed } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";

// Each shortcut needs the permission of the screen it opens, so the Owner (who
// takes no orders and runs no kitchen) is not offered New Order or the KDS.
const ACTIONS = [
  { href: "/pos", label: "New Order", icon: Plus, primary: true, permission: "orders.create" },
  { href: "/tables", label: "Tables", icon: LayoutGrid, permission: "tables.view" },
  { href: "/kds", label: "Kitchen Display", icon: ChefHat, permission: "kds.manage" },
  { href: "/reservations", label: "Reservations", icon: CalendarPlus, permission: "reservations.manage" },
  { href: "/menu", label: "Menu", icon: UtensilsCrossed, permission: "menu.view" },
];

export function QuickActions() {
  const user = useCurrentUser().data?.user;
  const actions = ACTIONS.filter((a) => hasPermission(user, a.permission));
  if (!actions.length) return null;
  return (
    <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none sm:flex-wrap">
      {actions.map((action) => (
        <Button
          key={action.href}
          variant={action.primary ? "default" : "outline"}
          size="sm"
          className={
            action.primary
              ? "h-11 sm:h-9 min-h-[44px] sm:min-h-0 shrink-0 rounded-xl px-4 text-xs font-semibold shadow-xs transition active:scale-97 gap-1.5"
              : "h-11 sm:h-9 min-h-[44px] sm:min-h-0 shrink-0 rounded-xl border-border/80 bg-card px-3.5 text-xs text-foreground hover:bg-secondary transition active:scale-97 gap-1.5"
          }
          render={<Link href={action.href} />}
        >
          <action.icon className="h-4 w-4" />
          <span>{action.label}</span>
        </Button>
      ))}
    </div>
  );
}
