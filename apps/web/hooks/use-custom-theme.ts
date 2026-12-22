"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { SessionUser } from "@nodedr-restaurant/types";
import { api } from "@/lib/api";
import {
  choiceForMode,
  modeOf,
  sanitizeThemePreference,
  type ThemeChoice,
  type ThemeMode,
  type ThemePreference,
} from "@/lib/themes";

/**
 * Selects, toggles and saves the signed-in user's colour theme and light/dark
 * mode. It only updates the cached user; CustomThemeSync shows the change.
 */
export function useCustomTheme(user?: SessionUser) {
  const queryClient = useQueryClient();
  const activeTheme = sanitizeThemePreference(user?.themePreference);
  const themeMode = user?.themeMode ?? null;
  const currentMode = modeOf(activeTheme, themeMode);

  const cache = (choice: ThemeChoice) =>
    queryClient.setQueryData<{ user: SessionUser; idleTimeoutMinutes?: number }>(["auth", "me"], (old) =>
      old ? { ...old, user: { ...old.user, ...choice } } : old,
    );

  const mutation = useMutation({
    // One save at a time, so quick changes reach the server in the order they were made.
    scope: { id: "theme" },
    mutationFn: (choice: ThemeChoice) => api.patch<ThemeChoice>("/auth/preferences/theme", choice),
    onMutate: (choice): ThemeChoice => {
      cache(choice);
      return { themePreference: activeTheme, themeMode };
    },
    onError: (_err, _choice, previous) => previous && cache(previous),
  });

  return {
    activeTheme,
    currentMode,
    selectTheme: (theme: ThemePreference) => mutation.mutate({ themePreference: theme, themeMode: null }),
    setMode: (mode: ThemeMode) => mutation.mutate(choiceForMode(activeTheme, mode)),
    toggleLightDark: () => mutation.mutate(choiceForMode(activeTheme, currentMode === "dark" ? "light" : "dark")),
    isSaving: mutation.isPending,
    error: mutation.error,
    resetError: mutation.reset,
  };
}
