import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { amend } from "../api";
import { useAct, useLive } from "../live";
import { may } from "../nav";
import { keepSignedIn, useMe } from "../session";
import { say, sayWhy } from "../toast";
import { Card, PageHead, Switch, useShown } from "../ui";
import { t } from "../words";

/** `also`: pages one gets to from this tab. */
type Tab = { to: string; name: string; needs: string; also?: string[]; about?: string; ownHead?: boolean };
const GROUPS: { name: string; tabs: Tab[] }[] = [
  {
    name: t("Restaurant"),
    tabs: [
      { to: "/settings", name: t("Profile, branch and tax"), needs: "edit_restaurant" },
      { to: "/settings/customer-experience", name: t("Customer experience"), needs: "edit_restaurant" },
      { to: "/website", name: t("Website and opening hours"), needs: "edit_website" },
    ],
  },
  {
    name: t("People"),
    tabs: [
      { to: "/settings/staff", name: t("Staff"), needs: "edit_restaurant" },
      { to: "/settings/roles", name: t("Roles & permissions"), needs: "edit_roles" },
      { to: "/settings/security", name: t("Security"), needs: "edit_restaurant", about: t("Protect your account") },
    ],
  },
  {
    name: t("Operations"),
    tabs: [
      { to: "/settings/devices", name: t("Phones and devices"), needs: "edit_restaurant", about: t("Phones that take orders for this restaurant") },
      { to: "/settings/printing", name: t("Printing and alerts"), needs: "edit_restaurant" },
      {
        to: "/settings/customer-screen",
        name: t("Customer screen"),
        needs: "edit_restaurant",
        about: t("The screen the customer sees, and the adverts it plays while idle"),
      },
      {
        to: "/settings/buzzers",
        name: t("Buzzers"),
        needs: "edit_restaurant",
        about: t("Paging buzzers: one per table, called from the kitchen when the order is ready"),
      },
    ],
  },
  {
    name: t("Finance"),
    tabs: [
      { to: "/settings/payment-gateways", name: t("Payment methods"), needs: "edit_money_rules", ownHead: true },
      { to: "/settings/tax", name: t("Tax & GST"), needs: "edit_restaurant" },
      { to: "/settings/finance", name: t("Limits and cash rules"), needs: "edit_money_rules" },
    ],
  },
  { name: t("Food safety"), tabs: [{ to: "/allergens", name: t("Allergen management"), needs: "declare_allergens confirm_allergens edit_restaurant" }] },
  {
    name: t("Administration"),
    tabs: [
      { to: "/settings/audit-log", name: t("Audit log"), needs: "edit_restaurant" },
      { to: "/settings/backup", name: t("Backup"), needs: "edit_restaurant", about: t("Manage the backups of this restaurant.") },
      { to: "/settings/integrations", name: t("Integrations"), needs: "edit_restaurant", about: t("Connect RestroFlow to the platforms you use") },
      {
        to: "/settings/advanced",
        name: t("Advanced"),
        needs: "edit_restaurant",
        about: t("Technical tools for integrations and multi-server setups"),
        also: ["/settings/api-keys", "/settings/webhooks"],
      },
    ],
  },
];
const isOn = (path: string, { to, also = [] }: Tab) => [to, ...also].some((one) => path === one || (one !== "/settings" && path.startsWith(`${one}/`)));

/** The head of every page of settings: what it is about above, its pages below. */
export function SettingsFrame({ children }: { children: ReactNode }) {
  const me = useMe();
  const { pathname } = useLocation();
  const rows = useShown<HTMLDivElement>(pathname);
  const groups = GROUPS.map((group) => ({ ...group, tabs: group.tabs.filter((tab) => may(me, tab.needs)) })).filter((group) => group.tabs.length);
  const now = groups.find((group) => group.tabs.some((tab) => isOn(pathname, tab))) ?? groups[0];
  const tab = now?.tabs.find((one) => isOn(pathname, one));
  return (
    <>
      {!tab?.ownHead && <PageHead title={t("Settings")} about={tab?.about ?? t("Restaurant, branch, and staff configuration")} />}
      <div className="flex flex-col gap-6">
        <div ref={rows} className="flex flex-col gap-2">
          <nav aria-label={t("Settings")} className="flex min-w-0 gap-1.5 overflow-x-auto pb-1">
            {groups.map((group) => (
              <Link
                key={group.name}
                to={group.tabs[0]!.to}
                aria-current={group === now ? "true" : undefined}
                className="flex shrink-0 items-center rounded-full bg-secondary px-3.5 py-1.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-[current]:bg-primary aria-[current]:text-primary-foreground"
              >
                {group.name}
              </Link>
            ))}
          </nav>
          {now && now.tabs.length > 1 && (
            <nav aria-label={now.name} className="flex min-w-0 gap-1 overflow-x-auto border-b border-border">
              {now.tabs.map((tab) => (
                <Link
                  key={tab.to}
                  to={tab.to}
                  aria-current={isOn(pathname, tab) ? "page" : undefined}
                  className="shrink-0 border-b-2 border-transparent px-3 pb-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-[current]:border-primary aria-[current]:text-foreground"
                >
                  {tab.name}
                </Link>
              ))}
            </nav>
          )}
        </div>
        {children}
      </div>
    </>
  );
}

/** One group of settings. What is not named in a change stays as it is. */
export function useSettings<T extends object>(path: string, done = t("Saved")) {
  const { data, error } = useLive<T>(path);
  const change = useAct(
    (some: Partial<Record<keyof T, unknown>>) => amend(path, some),
    () => {
      say(done);
      if (path === "restaurant") void keepSignedIn(); // the name stands in the header
    },
  );
  return {
    data,
    error,
    save: (some: Partial<Record<keyof T, unknown>>) => change.mutate(some, { onError: sayWhy }),
    busy: change.isPending,
    refused: change.error,
  };
}

export const Box = ({
  title,
  about,
  side,
  className = "",
  children,
}: {
  title: string;
  about?: ReactNode;
  side?: ReactNode;
  className?: string;
  children?: ReactNode;
}) => (
  <Card className={`gap-4! px-6! ${className}`}>
    <div className={side ? "flex flex-wrap items-start justify-between gap-4" : ""}>
      <div className={side ? "min-w-[min(100%,15rem)] flex-1" : ""}>
        <h2 className="text-[18px] font-medium">{title}</h2>
        {about && <p className="text-muted-foreground">{about}</p>}
      </div>
      {side}
    </div>
    {children}
  </Card>
);

/** A switch that saves at once. */
export const SwitchRow = ({
  label,
  hint,
  slim,
  ...props
}: {
  label: string;
  hint?: string;
  slim?: boolean;
  on: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) => (
  <div className={`flex items-center justify-between gap-4 border ${slim ? "rounded-xl border-border/70 px-3.5 py-2.5" : "rounded-lg border-border p-4"}`}>
    <div className="flex flex-col gap-0.5">
      <span className="leading-none font-medium">{label}</span>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
    <Switch label={label} {...props} />
  </div>
);

/** What most restaurants never need. */
export const AdvancedScreen = () => (
  <div className="grid gap-4 lg:grid-cols-2">
    {[
      ["/settings/api-keys", t("API keys"), t("Scoped, expiring keys for your website or other software.")],
      ["/settings/webhooks", t("Webhooks"), t("Send signed order and reservation events to your own systems.")],
    ].map(([to, name, about]) => (
      <Link key={to} to={to!}>
        <Card className="h-full gap-1! px-5!">
          <h2 className="text-base font-medium">{name}</h2>
          <p className="text-muted-foreground">{about}</p>
        </Card>
      </Link>
    ))}
  </div>
);
