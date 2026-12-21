// RestroFlow Settings navigation, pure so it can be unit-tested with `node --test`.

export interface SettingsTab {
  labelKey: string;
  href: string;
  /** Omit to show the tab to anyone who can reach /settings at all. */
  permission?: string;
  /** Other paths that belong to this tab (pages reached from it). */
  also?: string[];
}

export interface SettingsCategory {
  labelKey: string;
  tabs: SettingsTab[];
}

/**
 * RestroFlow Settings, grouped by what the Owner is looking for. Each page
 * appears once; a few tabs open a page that lives elsewhere in the app
 * (website, allergens) instead of copying it.
 */
export const SETTINGS_CATEGORIES: SettingsCategory[] = [
  {
    labelKey: "Restaurant",
    tabs: [
      { labelKey: "Profile, branch and tax", href: "/settings" },
      { labelKey: "Customer experience", href: "/settings/customer-experience" },
      { labelKey: "Website and opening hours", href: "/website", permission: "website.manage" },
    ],
  },
  {
    labelKey: "People",
    tabs: [
      { labelKey: "settings.tab.staff", href: "/settings/staff", permission: "users.manage" },
      { labelKey: "Roles & permissions", href: "/settings/roles", permission: "roles.manage" },
      { labelKey: "settings.tab.security", href: "/settings/security" },
    ],
  },
  {
    labelKey: "Operations",
    tabs: [
      { labelKey: "Phones and devices", href: "/settings/devices", permission: "users.manage" },
      { labelKey: "Printing and alerts", href: "/settings/printing", permission: "settings.manage" },
      { labelKey: "settings.tab.customerScreen", href: "/settings/customer-screen", permission: "settings.manage" },
      { labelKey: "settings.tab.buzzers", href: "/settings/buzzers", permission: "settings.manage" },
    ],
  },
  {
    labelKey: "Finance",
    tabs: [
      { labelKey: "Payment methods", href: "/settings/payment-gateways", permission: "settings.manage" },
      { labelKey: "Tax & GST", href: "/settings/tax", permission: "settings.manage" },
      { labelKey: "Limits and cash rules", href: "/settings/finance", permission: "settings.manage" },
    ],
  },
  {
    labelKey: "Food safety",
    tabs: [{ labelKey: "Allergen management", href: "/allergens", permission: "allergens.view" }],
  },
  {
    labelKey: "Administration",
    tabs: [
      { labelKey: "settings.tab.audit", href: "/settings/audit-log", permission: "audit_log.view" },
      { labelKey: "settings.tab.backup", href: "/settings/backup", permission: "backup.manage" },
      { labelKey: "settings.tab.integrations", href: "/settings/integrations", permission: "settings.manage" },
      {
        labelKey: "Advanced",
        href: "/settings/advanced",
        permission: "settings.manage",
        also: ["/settings/api-keys", "/settings/webhooks", "/settings/sync", "/settings/updates", "/settings/verifactu", "/simulator"],
      },
    ],
  },
];

const matches = (pathname: string, href: string) =>
  href === "/settings" ? pathname === "/settings" : pathname === href || pathname.startsWith(`${href}/`);

export function activeSettingsTab(pathname: string): { category: SettingsCategory; tab: SettingsTab } | undefined {
  for (const category of SETTINGS_CATEGORIES) {
    for (const tab of category.tabs) {
      if ([tab.href, ...(tab.also ?? [])].some((h) => matches(pathname, h))) return { category, tab };
    }
  }
  return undefined;
}
