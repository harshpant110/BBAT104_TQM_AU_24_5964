"use client";

import { useEffect } from "react";
import type { SessionUser } from "@nodedr-restaurant/types";
import { showUserTheme } from "@/lib/themes";

/** Shows the signed-in user's saved theme in this tab, and follows every change to it. */
export function CustomThemeSync({ user }: { user?: SessionUser }) {
  const id = user?.id;
  const themePreference = user?.themePreference;
  const themeMode = user?.themeMode;
  useEffect(() => {
    if (id) showUserTheme({ themePreference, themeMode });
  }, [id, themePreference, themeMode]);

  return null;
}
