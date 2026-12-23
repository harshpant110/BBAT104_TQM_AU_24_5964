// Per-tab theme helper. The colour theme and its light/dark mode live on the
// user row in PostgreSQL; sessionStorage only caches what this tab shows, so
// multi-role tabs in one browser never change each other's appearance. Until
// someone picks another one, every page shows DEFAULT_THEME_PREFERENCE,
// whatever the device's own light/dark setting is.

import {
  DEFAULT_THEME_PREFERENCE,
  THEME_OPTIONS,
  THEME_PREFERENCES,
  normalizeThemePreference as sanitizeThemePreference,
  type ThemePalettePreview as ThemeOption,
  type ThemePreference,
} from "@nodedr-restaurant/types";

// The list of themes and the default are the ones the server validates and stores.
export { DEFAULT_THEME_PREFERENCE, THEME_OPTIONS, THEME_PREFERENCES, sanitizeThemePreference };
export type { ThemeOption, ThemePreference };

export const TAB_THEME_STORAGE_KEY = "restroflow.theme";
export const TAB_THEME_MODE_STORAGE_KEY = "restroflow.themeMode";

export function getThemeOption(theme: ThemePreference): ThemeOption {
  return THEME_OPTIONS.find((t) => t.id === theme) ?? THEME_OPTIONS[0];
}

export function baseModeForTheme(theme: ThemePreference): "light" | "dark" {
  return getThemeOption(theme).baseMode;
}

/** How a page looks before anyone has chosen: <html> is sent like this, so there is nothing to flash. */
export const DEFAULT_THEME_MODE = baseModeForTheme(DEFAULT_THEME_PREFERENCE);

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

/** Set while a page of the restaurant's own website is on screen; staff themes then wait underneath. */
let siteMode: ThemeMode | null = null;

/** The light/dark mode this tab shows now. */
export function currentThemeMode(): ThemeMode {
  if (siteMode) return siteMode;
  return readTabThemeMode() ?? DEFAULT_THEME_MODE;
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
  return () => {
    modeListeners.delete(onChange);
  };
}

// The restaurant's website has a light/dark choice of its own: kept for this browser, the default until the guest picks,
// and separate from the staff app's per-tab theme in both directions.
export const SITE_THEME_STORAGE_KEY = "restaurant-site-theme";

/** Every page guests use. Staff pages and the kiosk are not in it. */
export const SITE_PATHS = /^\/(?:$|(?:our-menu|about|contact|order-online|account|takeaway|order|book|reservations\/cancel|bill|track|pay|t)(?:\/|$))/;

function savedSiteMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(SITE_THEME_STORAGE_KEY);
    return saved === "light" || saved === "dark" ? saved : DEFAULT_THEME_MODE;
  } catch {
    return siteMode ?? DEFAULT_THEME_MODE;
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

/** Back to the default theme (signing out). */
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

/** Remove `data-theme` from the document root on logout so the default palettes take over. */
export function resetDocumentTheme(doc?: Document | null): void {
  const target =
    doc !== undefined ? doc : typeof document !== "undefined" ? document : null;
  if (!target?.documentElement) return;
  delete target.documentElement.dataset.theme;
}

/** Tiny inline script (CSP-nonced) that shows this tab's theme before the page is drawn. */
export const TAB_THEME_BOOTSTRAP_SCRIPT = `try{var r=document.documentElement,t=null,m=null;try{t=sessionStorage.getItem("${TAB_THEME_STORAGE_KEY}");m=sessionStorage.getItem("${TAB_THEME_MODE_STORAGE_KEY}")}catch(e){}if(${JSON.stringify(THEME_PREFERENCES)}.indexOf(t)<0)t=null;if(t)r.dataset.theme=t;var d=t==="midnight-dark"||t!=="default-light"&&(m==="light"||m==="dark"?m:"${DEFAULT_THEME_MODE}")==="dark";r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light"}catch(e){}`;

/** The same for the website: runs after the script above and has the last word on guest pages. */
export const SITE_THEME_BOOTSTRAP_SCRIPT = `if(${SITE_PATHS}.test(location.pathname))try{var r=document.documentElement,s=null;try{s=localStorage.getItem("${SITE_THEME_STORAGE_KEY}")}catch(e){}var d=(s==="light"||s==="dark"?s:"${DEFAULT_THEME_MODE}")==="dark";r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light"}catch(e){}`;
