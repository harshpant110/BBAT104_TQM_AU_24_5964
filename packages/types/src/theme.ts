import { z } from "zod";

export const THEME_PREFERENCES = [
  "default-light",
  "midnight-dark",
  "ocean-blue",
  "emerald-green",
  "violet",
] as const;

export type ThemePreference = (typeof THEME_PREFERENCES)[number];

/** What everyone sees until they choose: staff, signed-out pages and the public website. The database column has the same default. */
export const DEFAULT_THEME_PREFERENCE: ThemePreference = "midnight-dark";

export const themePreferenceSchema = z.enum(THEME_PREFERENCES);
/** Light/dark on top of the colour theme; null = the theme's own base mode. */
export const themeModeSchema = z.enum(["light", "dark"]).nullable();
export type ThemeMode = z.infer<typeof themeModeSchema>;

/** Strictly accepts only the theme fields so client-supplied user IDs are rejected. */
export const updateThemePreferenceSchema = z.strictObject({
  themePreference: themePreferenceSchema,
  themeMode: themeModeSchema.default(null),
});
export type UpdateThemePreferenceDto = z.infer<typeof updateThemePreferenceSchema>;

export function isThemePreference(value: unknown): value is ThemePreference {
  return (
    typeof value === "string" &&
    (THEME_PREFERENCES as readonly string[]).includes(value)
  );
}

/** Map unknown, null, or corrupted values safely to the default theme. */
export function normalizeThemePreference(value: unknown): ThemePreference {
  return isThemePreference(value) ? value : DEFAULT_THEME_PREFERENCE;
}

export interface ThemePalettePreview {
  id: ThemePreference;
  label: string;
  description: string;
  baseMode: "light" | "dark";
  supportsDarkModeToggle: boolean;
  swatches: {
    background: string;
    card: string;
    primary: string;
    accent: string;
    border: string;
    foreground: string;
  };
}

export const THEME_OPTIONS: readonly ThemePalettePreview[] = [
  {
    id: "default-light",
    label: "Default Light",
    description: "Clean neutral surfaces for everyday clarity",
    baseMode: "light",
    supportsDarkModeToggle: false,
    swatches: {
      background: "#F7F7F5",
      card: "#FFFFFF",
      primary: "#27272A",
      accent: "#ECECEE",
      border: "#E4E4E7",
      foreground: "#18181B",
    },
  },
  {
    id: "midnight-dark",
    label: "Midnight Dark",
    description: "Low-glare dark surfaces with high contrast",
    baseMode: "dark",
    supportsDarkModeToggle: false,
    swatches: {
      background: "#111114",
      card: "#19191E",
      primary: "#A18AFF",
      accent: "#30284B",
      border: "#34343C",
      foreground: "#F4F4F5",
    },
  },
  {
    id: "ocean-blue",
    label: "Ocean Blue",
    description: "Calm blue accents across navigation and controls",
    baseMode: "light",
    supportsDarkModeToggle: true,
    swatches: {
      background: "#F3F7FB",
      card: "#FFFFFF",
      primary: "#0369A1",
      accent: "#E0F2FE",
      border: "#D6E3EF",
      foreground: "#0F172A",
    },
  },
  {
    id: "emerald-green",
    label: "Emerald Green",
    description: "Balanced green palette with clear visual focus",
    baseMode: "light",
    supportsDarkModeToggle: true,
    swatches: {
      background: "#F3F8F5",
      card: "#FFFFFF",
      primary: "#047857",
      accent: "#D1FAE5",
      border: "#CFE0D7",
      foreground: "#102018",
    },
  },
  {
    id: "violet",
    label: "Violet",
    description: "Distinctive violet highlights on soft neutral surfaces",
    baseMode: "light",
    supportsDarkModeToggle: true,
    swatches: {
      background: "#F6F5FA",
      card: "#FFFFFF",
      primary: "#6D4AFF",
      accent: "#F0EBFF",
      border: "#E2DCEE",
      foreground: "#18181B",
    },
  },
] as const;
