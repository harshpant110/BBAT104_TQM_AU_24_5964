"use client";

import { Tiro_Devanagari_Hindi } from "next/font/google";
import { Moon, Sun } from "lucide-react";
import { useLayoutEffect } from "react";
import { useThemeMode } from "@/hooks/use-theme-mode";
import { useI18n } from "@/lib/i18n/context";
import { chooseSiteMode, showSiteTheme } from "@/lib/themes";
import { cn } from "@/lib/utils";

// The display face covers Latin and Devanagari, so the headings keep one voice in English, Hindi and Marathi.
const display = Tiro_Devanagari_Hindi({ variable: "--font-site", weight: "400", subsets: ["latin"] });

/**
 * The restaurant's own colours, light or dark as the guest chose, for everything inside and for dialogs and menus,
 * which are drawn at the end of the body.
 */
export function SiteTheme({ className, children }: { className?: string; children: React.ReactNode }) {
  useLayoutEffect(() => {
    const names = ["site", display.variable];
    document.body.classList.add(...names);
    const leave = showSiteTheme();
    return () => {
      document.body.classList.remove(...names);
      leave();
    };
  }, []);
  return <div className={cn("site min-h-dvh bg-background text-foreground", display.variable, className)}>{children}</div>;
}

/** Sun and moon. Which one shows is decided in CSS, so it is right from the first paint. */
export function SiteThemeToggle({ className }: { className?: string }) {
  const { t } = useI18n();
  const dark = useThemeMode() === "dark";
  return (
    <button
      type="button"
      aria-pressed={dark}
      aria-label={t("Dark theme")}
      title={t(dark ? "Use the light theme" : "Use the dark theme")}
      onClick={() => chooseSiteMode(dark ? "light" : "dark")}
      className={cn("inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring print:hidden", className)}
    >
      <Sun className="hidden h-5 w-5 dark:block" strokeWidth={1.75} aria-hidden />
      <Moon className="h-5 w-5 dark:hidden" strokeWidth={1.75} aria-hidden />
    </button>
  );
}
