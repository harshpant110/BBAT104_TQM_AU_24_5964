// Per-tab theme helper built alongside next-themes.
// Authoritative preference lives on the user row in PostgreSQL; sessionStorage
// only caches the active tab's last-applied theme so multi-role tabs in the
// same browser profile never overwrite each other's appearance on reload.

export const THEME_PREFERENCES = [
  "default-light",
  "midnight-dark",
  "ocean-blue",
  "emerald-green",
  "violet",
] as const;

export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export const DEFAULT_THEME_PREFERENCE: ThemePreference = "default-light";
export const TAB_THEME_STORAGE_KEY = "restroflow.theme";
export const TAB_THEME_MODE_STORAGE_KEY = "restroflow.themeMode";

export interface ThemeOption {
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

export const THEME_OPTIONS: readonly ThemeOption[] = [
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

export function sanitizeThemePreference(value: unknown): ThemePreference {
  return typeof value === "string" &&
    (THEME_PREFERENCES as readonly string[]).includes(value)
    ? (value as ThemePreference)
    : DEFAULT_THEME_PREFERENCE;
}

export function getThemeOption(theme: ThemePreference): ThemeOption {
  return THEME_OPTIONS.find((t) => t.id === theme) ?? THEME_OPTIONS[0];
}

export function baseModeForTheme(theme: ThemePreference): "light" | "dark" {
  return getThemeOption(theme).baseMode;
}

export function readTabTheme(storage?: Storage | null): ThemePreference | null {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;
  if (!target) return null;
  try {
    const raw = target.getItem(TAB_THEME_STORAGE_KEY);
    if (!raw) return null;
    return sanitizeThemePreference(raw);
  } catch {
    return null;
  }
}

export function writeTabTheme(
  theme: ThemePreference,
  storage?: Storage | null,
): void {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;
  if (!target) return;
  try {
    target.setItem(TAB_THEME_STORAGE_KEY, sanitizeThemePreference(theme));
  } catch {
    // storage blocked
  }
}

export function readTabThemeMode(
  storage?: Storage | null,
): "light" | "dark" | null {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;
  if (!target) return null;
  try {
    const raw = target.getItem(TAB_THEME_MODE_STORAGE_KEY);
    return raw === "light" || raw === "dark" ? raw : null;
  } catch {
    return null;
  }
}

export function writeTabThemeMode(
  mode: "light" | "dark" | null,
  storage?: Storage | null,
): void {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;
  if (!target) return;
  try {
    if (mode === null) target.removeItem(TAB_THEME_MODE_STORAGE_KEY);
    else target.setItem(TAB_THEME_MODE_STORAGE_KEY, mode);
  } catch {
    // storage blocked
  }
}

export function clearTabTheme(storage?: Storage | null): void {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;
  if (!target) return;
  try {
    target.removeItem(TAB_THEME_STORAGE_KEY);
    target.removeItem(TAB_THEME_MODE_STORAGE_KEY);
  } catch {
    // storage blocked
  }
}

/**
 * Determine what clicking the header Sun/Moon toggle should do for the active theme.
 * - default-light <-> midnight-dark persists as the user's colour theme choice.
 * - accent themes (ocean-blue, emerald-green, violet) keep their palette and toggle light/dark mode.
 */
export function resolveModeToggleAction(
  currentTheme: ThemePreference,
  resolvedMode: "light" | "dark",
): { nextTheme: ThemePreference; nextMode: "light" | "dark"; persistTheme: boolean } {
  const nextMode: "light" | "dark" = resolvedMode === "dark" ? "light" : "dark";
  if (currentTheme === "default-light" || currentTheme === "midnight-dark") {
    return {
      nextTheme: nextMode === "dark" ? "midnight-dark" : "default-light",
      nextMode,
      persistTheme: true,
    };
  }
  return {
    nextTheme: currentTheme,
    nextMode,
    persistTheme: false,
  };
}

/** Apply `data-theme` attribute to the document root. */
export function applyDocumentTheme(
  theme: ThemePreference,
  doc?: Document | null,
): void {
  const target =
    doc !== undefined ? doc : typeof document !== "undefined" ? document : null;
  if (!target?.documentElement) return;
  target.documentElement.dataset.theme = sanitizeThemePreference(theme);
}

/** Remove `data-theme` from the document root on logout so :root defaults take over. */
export function resetDocumentTheme(doc?: Document | null): void {
  const target =
    doc !== undefined ? doc : typeof document !== "undefined" ? document : null;
  if (!target?.documentElement) return;
  delete target.documentElement.dataset.theme;
}

/** Tiny inline script (CSP-nonced) restoring this tab's cached colour theme before hydration. */
export const TAB_THEME_BOOTSTRAP_SCRIPT = `try{var t=sessionStorage.getItem("${TAB_THEME_STORAGE_KEY}");var ok={"default-light":1,"midnight-dark":1,"ocean-blue":1,"emerald-green":1,"violet":1};if(t&&ok[t]){document.documentElement.dataset.theme=t;var m=sessionStorage.getItem("${TAB_THEME_MODE_STORAGE_KEY}");if(t==="midnight-dark"||m==="dark"){document.documentElement.classList.add("dark");}else if(t==="default-light"||m==="light"){document.documentElement.classList.remove("dark");}}}catch(e){}`;
