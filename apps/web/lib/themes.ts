// Per-tab theme helper. The colour theme and its light/dark mode live on the
// user row in PostgreSQL; sessionStorage only caches what this tab shows, so
// multi-role tabs in one browser never change each other's appearance. Signed
// out, a tab follows the device's light/dark setting.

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

export type ThemeMode = "light" | "dark";
/** What is saved on the user row; a null mode means the theme's own base mode. */
export interface ThemeChoice {
  themePreference: ThemePreference;
  themeMode: ThemeMode | null;
}

/** The mode a saved choice is shown in. */
export function modeOf(theme: ThemePreference, mode: ThemeMode | null | undefined): ThemeMode {
  const option = getThemeOption(theme);
  return option.supportsDarkModeToggle && mode ? mode : option.baseMode;
}

/**
 * Switching light/dark: default-light <-> midnight-dark are two themes, the
 * accent themes keep their palette and change mode. Both are saved.
 */
export function choiceForMode(theme: ThemePreference, mode: ThemeMode): ThemeChoice {
  return getThemeOption(theme).supportsDarkModeToggle
    ? { themePreference: theme, themeMode: mode }
    : { themePreference: mode === "dark" ? "midnight-dark" : "default-light", themeMode: null };
}

const modeListeners = new Set<() => void>();
const DARK_QUERY = "(prefers-color-scheme: dark)";

/** Set while a page of the restaurant's own website is on screen; staff themes then wait underneath. */
let siteMode: ThemeMode | null = null;

/** The light/dark mode this tab shows now. */
export function currentThemeMode(): ThemeMode {
  if (siteMode) return siteMode;
  return readTabThemeMode() ?? (window.matchMedia(DARK_QUERY).matches ? "dark" : "light");
}

function showMode() {
  const mode = currentThemeMode();
  const root = document.documentElement;
  root.classList.toggle("dark", mode === "dark");
  root.style.colorScheme = mode;
  modeListeners.forEach((notify) => notify());
}

export function subscribeThemeMode(onChange: () => void): () => void {
  modeListeners.add(onChange);
  const device = window.matchMedia(DARK_QUERY);
  device.addEventListener("change", showMode);
  return () => {
    modeListeners.delete(onChange);
    device.removeEventListener("change", showMode);
  };
}

// The restaurant's website has a light/dark choice of its own: kept for this browser, light until the guest picks,
// and separate from the staff app's per-tab theme in both directions.
export const SITE_THEME_STORAGE_KEY = "restaurant-site-theme";

/** Every page guests use. Staff pages and the kiosk are not in it. */
export const SITE_PATHS = /^\/(?:$|(?:our-menu|about|contact|order-online|account|takeaway|order|book|reservations\/cancel|bill|track|pay|t)(?:\/|$))/;

function savedSiteMode(): ThemeMode {
  try {
    return localStorage.getItem(SITE_THEME_STORAGE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return siteMode ?? "light";
  }
}

/** A website page is on screen: show the guest's choice until the returned function runs. */
export function showSiteTheme(): () => void {
  const show = () => {
    siteMode = savedSiteMode();
    showMode();
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === SITE_THEME_STORAGE_KEY || e.key === null) show();
  };
  show();
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener("storage", onStorage);
    siteMode = null;
    showMode();
  };
}

export function chooseSiteMode(mode: ThemeMode): void {
  try {
    localStorage.setItem(SITE_THEME_STORAGE_KEY, mode);
  } catch {
    // storage blocked: the choice lasts until the page is left
  }
  siteMode = mode;
  showMode();
}

/** Show a signed-in user's saved theme in this tab. */
export function showUserTheme(user: { themePreference?: unknown; themeMode?: ThemeMode | null }): void {
  const theme = sanitizeThemePreference(user.themePreference);
  applyDocumentTheme(theme);
  writeTabTheme(theme);
  writeTabThemeMode(modeOf(theme, user.themeMode));
  showMode();
}

/** Back to the device's own light/dark setting (signing out). */
export function forgetUserTheme(): void {
  clearTabTheme();
  resetDocumentTheme();
  showMode();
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

/** Tiny inline script (CSP-nonced) that shows this tab's theme before the page is drawn. */
export const TAB_THEME_BOOTSTRAP_SCRIPT = `try{var r=document.documentElement,t=null,m=null;try{t=sessionStorage.getItem("${TAB_THEME_STORAGE_KEY}");m=sessionStorage.getItem("${TAB_THEME_MODE_STORAGE_KEY}")}catch(e){}var ok={"default-light":1,"midnight-dark":1,"ocean-blue":1,"emerald-green":1,"violet":1};if(t&&ok[t])r.dataset.theme=t;var d=t==="midnight-dark"||m==="dark"||(m!=="light"&&t!=="default-light"&&matchMedia("${DARK_QUERY}").matches);r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light"}catch(e){}`;

/** The same for the website: runs after the script above and has the last word on guest pages. */
export const SITE_THEME_BOOTSTRAP_SCRIPT = `if(${SITE_PATHS}.test(location.pathname))try{var r=document.documentElement,d=false;try{d=localStorage.getItem("${SITE_THEME_STORAGE_KEY}")==="dark"}catch(e){}r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light"}catch(e){}`;
