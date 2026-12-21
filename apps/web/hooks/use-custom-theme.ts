"use client";

import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import type { SessionUser } from "@nodedr-restaurant/types";
import { api } from "@/lib/api";
import {
  applyDocumentTheme,
  baseModeForTheme,
  readTabThemeMode,
  resolveModeToggleAction,
  sanitizeThemePreference,
  writeTabTheme,
  writeTabThemeMode,
  type ThemePreference,
} from "@/lib/themes";

/**
 * Shared client hook for selecting, toggling, and persisting the active user's
 * colour theme on top of next-themes (single source of truth for light/dark).
 */
export function useCustomTheme(user?: SessionUser) {
  const { resolvedTheme, setTheme } = useTheme();
  const queryClient = useQueryClient();
  const activeTheme = sanitizeThemePreference(user?.themePreference);
  const currentMode: "light" | "dark" =
    resolvedTheme === "dark" ? "dark" : "light";

  const mutation = useMutation({
    mutationFn: (themePreference: ThemePreference) =>
      api.patch<{ themePreference: ThemePreference }>(
        "/auth/preferences/theme",
        { themePreference },
      ),
    onMutate: (nextTheme) => {
      const previousTheme = activeTheme;
      const previousMode = readTabThemeMode() ?? currentMode;
      const nextMode = baseModeForTheme(nextTheme);

      applyDocumentTheme(nextTheme);
      writeTabTheme(nextTheme);
      writeTabThemeMode(nextMode);
      setTheme(nextMode);

      queryClient.setQueryData<{ user: SessionUser; idleTimeoutMinutes?: number }>(
        ["auth", "me"],
        (old) =>
          old
            ? {
                ...old,
                user: { ...old.user, themePreference: nextTheme },
              }
            : old,
      );

      return { previousTheme, previousMode };
    },
    onError: (_err, _nextTheme, context) => {
      if (!context) return;
      applyDocumentTheme(context.previousTheme);
      writeTabTheme(context.previousTheme);
      writeTabThemeMode(context.previousMode);
      setTheme(context.previousMode);

      queryClient.setQueryData<{ user: SessionUser; idleTimeoutMinutes?: number }>(
        ["auth", "me"],
        (old) =>
          old
            ? {
                ...old,
                user: { ...old.user, themePreference: context.previousTheme },
              }
            : old,
      );
    },
    onSuccess: (data) => {
      const saved = sanitizeThemePreference(data.themePreference);
      applyDocumentTheme(saved);
      writeTabTheme(saved);
      queryClient.setQueryData<{ user: SessionUser; idleTimeoutMinutes?: number }>(
        ["auth", "me"],
        (old) =>
          old
            ? {
                ...old,
                user: { ...old.user, themePreference: saved },
              }
            : old,
      );
    },
  });

  const selectTheme = useCallback(
    (nextTheme: ThemePreference) => {
      const safe = sanitizeThemePreference(nextTheme);
      mutation.mutate(safe);
    },
    [mutation],
  );

  const toggleLightDark = useCallback(() => {
    const action = resolveModeToggleAction(activeTheme, currentMode);
    if (action.persistTheme) {
      mutation.mutate(action.nextTheme);
      return;
    }
    writeTabThemeMode(action.nextMode);
    setTheme(action.nextMode);
  }, [activeTheme, currentMode, mutation, setTheme]);

  const setAccentMode = useCallback(
    (mode: "light" | "dark") => {
      if (activeTheme === "default-light" || activeTheme === "midnight-dark") {
        mutation.mutate(mode === "dark" ? "midnight-dark" : "default-light");
        return;
      }
      writeTabThemeMode(mode);
      setTheme(mode);
    },
    [activeTheme, mutation, setTheme],
  );

  return {
    activeTheme,
    currentMode,
    selectTheme,
    toggleLightDark,
    setAccentMode,
    isSaving: mutation.isPending,
    error: mutation.error,
    resetError: mutation.reset,
  };
}
