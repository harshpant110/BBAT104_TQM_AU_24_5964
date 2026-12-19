"use client";

import Link from "next/link";
import { useI18n } from "@/lib/i18n/context";
import { SettingsTabs } from "@/components/settings/settings-tabs";
import { Card } from "@/components/ui/card";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useBranch } from "@/hooks/use-branch";
import { useSettings } from "@/hooks/use-settings";

// Technical tools most restaurants never need, kept out of the everyday
// Settings tabs. App updates are not listed: RestroFlow ships without the
// self-updater (see docs/restroflow/operations.md).
const TOOLS = [
  { href: "/settings/api-keys", title: "settings.tab.apiKeys", text: "Scoped, expiring keys for your website or other software." },
  { href: "/settings/webhooks", title: "settings.tab.webhooks", text: "Send signed order and reservation events to your own systems.", permission: "settings.manage" },
  { href: "/settings/sync", title: "settings.tab.sync", text: "Sync this server with another RestroFlow server.", permission: "settings.manage" },
  { href: "/simulator", title: "settings.tab.simulator", text: "Preview the staff and guest screens on different devices.", permission: "settings.manage" },
  { href: "/settings/verifactu", title: "settings.tab.verifactu", text: "Spanish invoice reporting.", permission: "settings.manage", country: "ES" },
];

export default function AdvancedSettingsPage() {
  const { t } = useI18n();
  const user = useCurrentUser().data?.user;
  const { branchId } = useBranch();
  const country = useSettings(branchId).data?.branch.country;
  const tools = TOOLS.filter(
    (x) => (!x.permission || hasPermission(user, x.permission)) && (!x.country || x.country === country),
  );

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{t("Settings")}</h1>
        <p className="text-sm text-muted-foreground">{t("Technical tools for integrations and multi-server setups")}</p>
      </div>
      <SettingsTabs />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {tools.map((x) => (
          <Link key={x.href} href={x.href} className="group">
            <Card className="flex h-full flex-col gap-1 p-5 transition-colors group-hover:border-primary/50">
              <h2 className="text-[16px] font-medium text-foreground">{t(x.title)}</h2>
              <p className="text-sm text-muted-foreground">{t(x.text)}</p>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
