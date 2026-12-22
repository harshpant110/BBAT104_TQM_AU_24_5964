"use client";

import { useEffect, useRef } from "react";
import { useTheme } from "next-themes";
import type { SessionUser } from "@nodedr-restaurant/types";
import {
  applyDocumentTheme,
  baseModeForTheme,
  readTabTheme,
  readTabThemeMode,
  sanitizeThemePreference,
  writeTabTheme,
  writeTabThemeMode,
} from "@/lib/themes";

/**
 * Synchronizes this tab's DOM theme attributes with the authenticated user's
 * persisted database preference without bleeding across multi-role browser tabs.
 */
export function CustomThemeSync({ user }: { user?: SessionUser }) {
  const { setTheme } = useTheme();
  const lastUserIdRef = useRef<string | null>(null);
  const lastPrefRef = useRef<string | null>(null);

  useEffect(() => {
    if (!user?.id) return;
    const pref = sanitizeThemePreference(user.themePreference);
    const sameUserAndPref =
      lastUserIdRef.current === user.id && lastPrefRef.current === pref;
    if (sameUserAndPref) return;

    const cachedTheme = readTabTheme();
    const cachedMode = readTabThemeMode();
    applyDocumentTheme(pref);
    writeTabTheme(pref);

    // If this tab already had a dark-mode override for the same accent theme,
    // keep it on refresh; otherwise apply the theme's canonical base mode.
    const preserveAccentMode =
      cachedTheme === pref &&
      pref !== "default-light" &&
      pref !== "midnight-dark" &&
      (cachedMode === "light" || cachedMode === "dark");
    const targetMode = preserveAccentMode ? cachedMode : baseModeForTheme(pref);

    writeTabThemeMode(targetMode);
    setTheme(targetMode);
    lastUserIdRef.current = user.id;
    lastPrefRef.current = pref;
  }, [user?.id, user?.themePreference, setTheme]);

  return null;
}
