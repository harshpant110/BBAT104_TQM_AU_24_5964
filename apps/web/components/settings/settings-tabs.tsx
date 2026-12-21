"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { useI18n } from "@/lib/i18n/context";
import { usePathname } from "next/navigation";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useNavBadges } from "@/hooks/use-nav-badges";
import { cn } from "@/lib/utils";
import { NavDot } from "@/components/layout/nav-dot";
import { SETTINGS_CATEGORIES, activeSettingsTab, type SettingsTab } from "@/lib/settings-nav";

export function SettingsTabs() {
  const pathname = usePathname() ?? "";
  const { t, locale } = useI18n();
  const activeLink = useRef<HTMLAnchorElement>(null);
  const { data } = useCurrentUser();
  const user = data?.user;
  const badges = useNavBadges();

  const visible = SETTINGS_CATEGORIES.map((c) => ({
    ...c,
    tabs: c.tabs.filter((tab) => !tab.permission || hasPermission(user, tab.permission)),
  })).filter((c) => c.tabs.length > 0);
  const active = activeSettingsTab(pathname);
  const current = visible.find((c) => c.labelKey === active?.category.labelKey) ?? visible[0];

  useEffect(() => {
    const link = activeLink.current;
    const nav = link?.parentElement;
    if (!link || !nav) return;
    const left = link.getBoundingClientRect().left - nav.getBoundingClientRect().left;
    if (left < 0) nav.scrollLeft += left;
    else if (left + link.offsetWidth > nav.clientWidth) nav.scrollLeft += left + link.offsetWidth - nav.clientWidth;
  }, [pathname, locale]);

  const dot = (tabs: SettingsTab[]) =>
    tabs.some((tab) => [tab.href, ...(tab.also ?? [])].some((h) => badges.settingsTabs[h]));

  return (
    <div className="flex flex-col gap-2">
      <nav aria-label={t("nav.settings")} className="flex min-w-0 gap-1.5 overflow-x-auto pb-1">
        {visible.map((c) => {
          const isActive = c === current;
          return (
            <Link
              key={c.labelKey}
              href={c.tabs[0].href}
              ref={isActive ? activeLink : undefined}
              aria-current={isActive ? "true" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors",
                isActive ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground",
              )}
            >
              {t(c.labelKey)}
              {dot(c.tabs) ? <NavDot className="ml-0" /> : null}
            </Link>
          );
        })}
      </nav>
      {current && current.tabs.length > 1 && (
        <nav aria-label={t(current.labelKey)} className="flex min-w-0 gap-1 overflow-x-auto border-b border-border">
          {current.tabs.map((tab) => {
            const isActive = active?.tab.href === tab.href;
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 pb-3 text-sm font-medium transition-colors",
                  isActive
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {t(tab.labelKey)}
                {dot([tab]) ? <NavDot className="ml-0" /> : null}
              </Link>
            );
          })}
        </nav>
      )}
    </div>
  );
}
