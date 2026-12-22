import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_THEME_PREFERENCE,
  TAB_THEME_BOOTSTRAP_SCRIPT,
  TAB_THEME_MODE_STORAGE_KEY,
  TAB_THEME_STORAGE_KEY,
  THEME_OPTIONS,
  THEME_PREFERENCES,
  applyDocumentTheme,
  baseModeForTheme,
  clearTabTheme,
  readTabTheme,
  readTabThemeMode,
  resetDocumentTheme,
  resolveModeToggleAction,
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

test("invalid or missing theme values fall back safely to default-light", () => {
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

test("Dark Mode toggle switches default-light <-> midnight-dark and preserves accent palettes", () => {
  assert.deepEqual(resolveModeToggleAction("default-light", "light"), {
    nextTheme: "midnight-dark",
    nextMode: "dark",
    persistTheme: true,
  });
  assert.deepEqual(resolveModeToggleAction("midnight-dark", "dark"), {
    nextTheme: "default-light",
    nextMode: "light",
    persistTheme: true,
  });
  for (const accent of ["ocean-blue", "emerald-green", "violet"] as const) {
    assert.deepEqual(resolveModeToggleAction(accent, "light"), {
      nextTheme: accent,
      nextMode: "dark",
      persistTheme: false,
    });
    assert.deepEqual(resolveModeToggleAction(accent, "dark"), {
      nextTheme: accent,
      nextMode: "light",
      persistTheme: false,
    });
  }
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
