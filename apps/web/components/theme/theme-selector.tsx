"use client";

import { useRef } from "react";
import { Check, Loader2 } from "lucide-react";
import type { SessionUser } from "@nodedr-restaurant/types";
import { Switch } from "@/components/ui/switch";
import { useCustomTheme } from "@/hooks/use-custom-theme";
import { useI18n } from "@/lib/i18n/context";
import {
  THEME_OPTIONS,
  getThemeOption,
  type ThemePreference,
} from "@/lib/themes";
import { cn } from "@/lib/utils";

/**
 * Accessible five-theme selector with visual swatches, keyboard navigation,
 * instant preview, and server-side persistence scoped to the active user.
 */
export function ThemeSelector({ user }: { user?: SessionUser }) {
  const { t } = useI18n();
  const {
    activeTheme,
    currentMode,
    selectTheme,
    setAccentMode,
    isSaving,
    error,
    resetError,
  } = useCustomTheme(user);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const copy: Record<ThemePreference, { name: string; description: string }> = {
    "default-light": {
      name: t("Default Light"),
      description: t("Clean neutral surfaces for everyday clarity"),
    },
    "midnight-dark": {
      name: t("Midnight Dark"),
      description: t("Low-glare dark surfaces with high contrast"),
    },
    "ocean-blue": {
      name: t("Ocean Blue"),
      description: t("Calm blue accents across navigation and controls"),
    },
    "emerald-green": {
      name: t("Emerald Green"),
      description: t("Balanced green palette with clear visual focus"),
    },
    violet: {
      name: t("Violet"),
      description: t("Distinctive violet highlights on soft neutral surfaces"),
    },
  };

  const activeOption = getThemeOption(activeTheme);
  const activeLabel = copy[activeTheme].name;

  function moveFocusAndSelect(nextIndex: number) {
    const count = THEME_OPTIONS.length;
    const wrapped = (nextIndex + count) % count;
    const nextOption = THEME_OPTIONS[wrapped];
    itemRefs.current[wrapped]?.focus();
    resetError();
    selectTheme(nextOption.id);
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        role="radiogroup"
        aria-label={t("Select a colour theme")}
        className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
      >
        {THEME_OPTIONS.map((option, index) => {
          const selected = option.id === activeTheme;
          const labels = copy[option.id];
          return (
            <button
              key={option.id}
              ref={(el) => {
                itemRefs.current[index] = el;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              disabled={isSaving && selected}
              onClick={() => {
                resetError();
                selectTheme(option.id);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                  e.preventDefault();
                  moveFocusAndSelect(index + 1);
                } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                  e.preventDefault();
                  moveFocusAndSelect(index - 1);
                } else if (e.key === "Home") {
                  e.preventDefault();
                  moveFocusAndSelect(0);
                } else if (e.key === "End") {
                  e.preventDefault();
                  moveFocusAndSelect(THEME_OPTIONS.length - 1);
                }
              }}
              className={cn(
                "group flex flex-col gap-2.5 rounded-xl border bg-card p-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                selected
                  ? "border-primary bg-accent/40 ring-2 ring-primary/25"
                  : "border-border hover:border-input hover:bg-secondary/60",
              )}
            >
              {/* Palette preview miniature */}
              <div
                aria-hidden="true"
                className="flex h-12 w-full overflow-hidden rounded-lg border"
                style={{
                  backgroundColor: option.swatches.background,
                  borderColor: option.swatches.border,
                }}
              >
                <div
                  className="flex w-7 shrink-0 flex-col gap-1.5 border-r p-1.5"
                  style={{
                    backgroundColor: option.swatches.card,
                    borderColor: option.swatches.border,
                  }}
                >
                  <span
                    className="h-2 w-full rounded-sm"
                    style={{ backgroundColor: option.swatches.primary }}
                  />
                  <span
                    className="h-1.5 w-3/4 rounded-sm"
                    style={{ backgroundColor: option.swatches.accent }}
                  />
                  <span
                    className="h-1.5 w-full rounded-sm opacity-60"
                    style={{ backgroundColor: option.swatches.border }}
                  />
                </div>
                <div className="flex flex-1 flex-col justify-between p-1.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span
                      className="h-2 w-12 rounded-sm opacity-75"
                      style={{ backgroundColor: option.swatches.foreground }}
                    />
                    <span
                      className="h-3 w-7 rounded-sm"
                      style={{ backgroundColor: option.swatches.primary }}
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-4 flex-1 rounded-sm border"
                      style={{
                        backgroundColor: option.swatches.card,
                        borderColor: option.swatches.border,
                      }}
                    />
                    <span
                      className="h-4 w-8 rounded-sm"
                      style={{ backgroundColor: option.swatches.accent }}
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {labels.name}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {labels.description}
                  </p>
                </div>
                {selected && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground">
                    <Check className="h-3 w-3" aria-hidden="true" />
                    {t("Active")}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {activeOption.supportsDarkModeToggle && (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-secondary/40 px-3.5 py-2.5">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">{t("Dark mode")}</p>
            <p className="text-xs text-muted-foreground">
              {t("Use dark surfaces with the active {theme} colour accent.", {
                theme: activeLabel,
              })}
            </p>
          </div>
          <Switch
            checked={currentMode === "dark"}
            aria-label={t("Dark mode")}
            onCheckedChange={(checked) => setAccentMode(checked ? "dark" : "light")}
          />
        </div>
      )}

      {isSaving && (
        <p
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {t("Saving theme…")}
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {t("Could not save your theme preference. Your previous theme has been restored.")}
        </p>
      )}
    </div>
  );
}
