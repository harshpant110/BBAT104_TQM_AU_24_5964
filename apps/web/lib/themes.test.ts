import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_THEME_MODE,
  DEFAULT_THEME_PREFERENCE,
  SITE_PATHS,
  SITE_THEME_BOOTSTRAP_SCRIPT,
  SITE_THEME_STORAGE_KEY,
  TAB_THEME_BOOTSTRAP_SCRIPT,
  TAB_THEME_MODE_STORAGE_KEY,
  TAB_THEME_STORAGE_KEY,
  THEME_OPTIONS,
  THEME_PREFERENCES,
  applyDocumentTheme,
  baseModeForTheme,
  choiceForMode,
  clearTabTheme,
  readTabTheme,
  modeOf,
  readTabThemeMode,
  resetDocumentTheme,
  sanitizeThemePreference,
  writeTabTheme,
  writeTabThemeMode,
} from "./themes.ts";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

test("defines all five custom themes with complete previews and distinct primary swatches", () => {
  assert.deepEqual(THEME_PREFERENCES, [
    "default-light",
    "midnight-dark",
    "ocean-blue",
    "emerald-green",
    "violet",
  ]);
  assert.equal(THEME_OPTIONS.length, 5);
  assert.equal(
    new Set(THEME_OPTIONS.map((o) => o.id)).size,
    5,
  );
  assert.equal(
    new Set(THEME_OPTIONS.map((o) => o.swatches.primary)).size,
    5,
  );
  assert.equal(baseModeForTheme("midnight-dark"), "dark");
  assert.equal(baseModeForTheme("default-light"), "light");
  assert.equal(baseModeForTheme("ocean-blue"), "light");
  assert.equal(baseModeForTheme("emerald-green"), "light");
  assert.equal(baseModeForTheme("violet"), "light");
});

test("invalid or missing theme values fall back safely to the default theme", () => {
  assert.equal(sanitizeThemePreference(undefined), DEFAULT_THEME_PREFERENCE);
  assert.equal(sanitizeThemePreference(null), DEFAULT_THEME_PREFERENCE);
  assert.equal(sanitizeThemePreference(""), DEFAULT_THEME_PREFERENCE);
  assert.equal(sanitizeThemePreference("unknown-theme"), DEFAULT_THEME_PREFERENCE);
  assert.equal(sanitizeThemePreference(123), DEFAULT_THEME_PREFERENCE);
  for (const theme of THEME_PREFERENCES) {
    assert.equal(sanitizeThemePreference(theme), theme);
  }
});

test("per-tab storage keeps independent preferences without cross-tab pollution", () => {
  const tabA = makeMemoryStorage();
  const tabB = makeMemoryStorage();

  writeTabTheme("ocean-blue", tabA);
  writeTabTheme("emerald-green", tabB);
  writeTabThemeMode("dark", tabA);

  assert.equal(readTabTheme(tabA), "ocean-blue");
  assert.equal(readTabTheme(tabB), "emerald-green");
  assert.equal(readTabThemeMode(tabA), "dark");
  assert.equal(readTabThemeMode(tabB), null);

  // Corrupt values in storage sanitize to the default theme.
  tabB.setItem(TAB_THEME_STORAGE_KEY, "tampered");
  assert.equal(readTabTheme(tabB), DEFAULT_THEME_PREFERENCE);
  tabB.setItem(TAB_THEME_MODE_STORAGE_KEY, "sepia");
  assert.equal(readTabThemeMode(tabB), null);

  clearTabTheme(tabA);
  assert.equal(readTabTheme(tabA), null);
  assert.equal(readTabThemeMode(tabA), null);
});

test("switching light/dark swaps the two default themes and keeps accent palettes", () => {
  assert.deepEqual(choiceForMode("default-light", "dark"), { themePreference: "midnight-dark", themeMode: null });
  assert.deepEqual(choiceForMode("midnight-dark", "light"), { themePreference: "default-light", themeMode: null });
  for (const accent of ["ocean-blue", "emerald-green", "violet"] as const) {
    assert.deepEqual(choiceForMode(accent, "dark"), { themePreference: accent, themeMode: "dark" });
    assert.equal(modeOf(accent, "dark"), "dark");
    assert.equal(modeOf(accent, null), "light");
  }
  // A leftover mode never turns a default theme into the other one.
  assert.equal(modeOf("midnight-dark", "light"), "dark");
  assert.equal(modeOf("default-light", "dark"), "light");
});

test("applies and resets document root data-theme safely", () => {
  const fakeDoc = { documentElement: { dataset: {} as DOMStringMap } } as unknown as Document;
  applyDocumentTheme("ocean-blue", fakeDoc);
  assert.equal(fakeDoc.documentElement.dataset.theme, "ocean-blue");
  applyDocumentTheme("invalid" as never, fakeDoc);
  assert.equal(fakeDoc.documentElement.dataset.theme, DEFAULT_THEME_PREFERENCE);
  resetDocumentTheme(fakeDoc);
  assert.equal(fakeDoc.documentElement.dataset.theme, undefined);
});

test("bootstrap script references only the five allowed themes and per-tab sessionStorage", () => {
  assert.ok(TAB_THEME_BOOTSTRAP_SCRIPT.includes("sessionStorage"));
  assert.ok(!TAB_THEME_BOOTSTRAP_SCRIPT.includes("localStorage"));
  for (const theme of THEME_PREFERENCES) {
    assert.ok(TAB_THEME_BOOTSTRAP_SCRIPT.includes(theme), theme);
  }
});

/** Run the inline scripts the way the page head does, and say which mode the page is first drawn in. */
function firstPaint(pathname: string, opts: { site?: string; staffTheme?: string; staffMode?: string; blocked?: boolean } = {}) {
  const classes = new Set<string>();
  const root = {
    dataset: {} as Record<string, string>,
    style: { colorScheme: "" },
    classList: { toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)) },
  };
  const local = makeMemoryStorage();
  const session = makeMemoryStorage();
  if (opts.site) local.setItem(SITE_THEME_STORAGE_KEY, opts.site);
  if (opts.staffTheme) session.setItem(TAB_THEME_STORAGE_KEY, opts.staffTheme);
  if (opts.staffMode) session.setItem(TAB_THEME_MODE_STORAGE_KEY, opts.staffMode);
  const blocked = { getItem: () => { throw new Error("storage blocked"); } };
  // A device set to light must not matter, so matchMedia is not there to ask.
  new Function("document", "location", "localStorage", "sessionStorage", "matchMedia", `${TAB_THEME_BOOTSTRAP_SCRIPT}\n${SITE_THEME_BOOTSTRAP_SCRIPT}`)(
    { documentElement: root }, { pathname }, opts.blocked ? blocked : local, opts.blocked ? blocked : session, undefined,
  );
  assert.equal(root.style.colorScheme, classes.has("dark") ? "dark" : "light");
  return classes.has("dark") ? "dark" : "light";
}

const GUEST_PAGES = ["/", "/our-menu", "/about", "/contact", "/order-online", "/account", "/account/orders/1", "/takeaway", "/takeaway/x", "/order/qr", "/book", "/reservations/cancel/t", "/bill/t", "/track/t", "/pay/t", "/t/nfc"];
const STAFF_PAGES = ["/dashboard", "/workspace", "/orders", "/tables", "/team", "/pos", "/kds", "/login", "/reservations", "/reservations/calendar", "/kiosk/abc", "/accounting", "/payroll", "/inventory", "/recipes", "/attendance", "/reports", "/settings"];

test("Midnight Dark is the default, and every page is first drawn in it", () => {
  assert.equal(DEFAULT_THEME_PREFERENCE, "midnight-dark");
  assert.equal(DEFAULT_THEME_MODE, "dark");
  for (const path of [...GUEST_PAGES, ...STAFF_PAGES]) {
    assert.equal(firstPaint(path), "dark", path);
    assert.equal(firstPaint(path, { blocked: true }), "dark", path);
  }
  // Values nobody could have picked count as no choice.
  assert.equal(firstPaint("/", { site: "purple" }), "dark");
  assert.equal(firstPaint("/dashboard", { staffTheme: "neon", staffMode: "sepia" }), "dark");
});

test("a saved light choice is drawn first after a refresh", () => {
  for (const path of GUEST_PAGES) assert.equal(firstPaint(path, { site: "light" }), "light", path);
  for (const path of STAFF_PAGES) {
    assert.equal(firstPaint(path, { staffTheme: "default-light", staffMode: "light" }), "light", path);
    assert.equal(firstPaint(path, { staffTheme: "ocean-blue", staffMode: "light" }), "light", path);
    assert.equal(firstPaint(path, { staffTheme: "ocean-blue", staffMode: "dark" }), "dark", path);
  }
  // The two fixed-mode themes are right without a stored mode.
  assert.equal(firstPaint("/dashboard", { staffTheme: "default-light" }), "light");
  assert.equal(firstPaint("/dashboard", { staffTheme: "midnight-dark" }), "dark");
});

test("the website theme and the staff theme never reach each other's pages", () => {
  for (const path of GUEST_PAGES) {
    assert.equal(SITE_PATHS.test(path), true, path);
    assert.equal(firstPaint(path, { staffTheme: "default-light", staffMode: "light" }), "dark", path);
  }
  for (const path of STAFF_PAGES) {
    assert.equal(SITE_PATHS.test(path), false, path);
    assert.equal(firstPaint(path, { site: "light" }), "dark", path);
  }
});
