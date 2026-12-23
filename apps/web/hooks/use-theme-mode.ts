"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_THEME_MODE, currentThemeMode, subscribeThemeMode } from "@/lib/themes";

/** This tab's light/dark mode, for the few places that need it outside CSS. */
export const useThemeMode = () => useSyncExternalStore(subscribeThemeMode, currentThemeMode, () => DEFAULT_THEME_MODE);
