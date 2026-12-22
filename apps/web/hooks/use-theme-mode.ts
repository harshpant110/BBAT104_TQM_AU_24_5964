"use client";

import { useSyncExternalStore } from "react";
import { currentThemeMode, subscribeThemeMode } from "@/lib/themes";

/** This tab's light/dark mode, for the few places that need it outside CSS. */
export const useThemeMode = () => useSyncExternalStore(subscribeThemeMode, currentThemeMode, () => "light" as const);
