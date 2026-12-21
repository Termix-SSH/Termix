import { useCallback, useLayoutEffect } from "react";
import { useTheme } from "@/components/theme-provider";
import { getUserPreferences, saveUserPreferences } from "@/api/open-tabs-api";
import { setAccent } from "@/theme/accent";
import { setUiFont } from "@/theme/ui-font";
import {
  chooseThemeForAccount,
  resolveThemeId,
  useLookState,
} from "./theme-choice";

const LOCAL_THEME_KEY = "vite-ui-theme";

function readLocalTheme(): string | null {
  try {
    return localStorage.getItem(LOCAL_THEME_KEY);
  } catch {
    return null;
  }
}

/**
 * Shows the theme the look settles on once it is known. A theme someone
 * picked themselves is kept in this browser too; a default is only shown,
 * so a later default change still reaches them.
 */
export function useLookTheme(): void {
  const { theme, setTheme } = useTheme();
  const look = useLookState();

  useLayoutEffect(() => {
    if (!look.loaded) return;
    const next = resolveThemeId(look.response, readLocalTheme());
    if (next === theme) return;
    setTheme(next, !!look.response?.themeId);
    // Only when the look itself changes, not on every theme switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look]);
}

/**
 * Picks a theme for this user: shown now and kept in this browser. Unless
 * they keep settings on this device only, it is saved to their account too,
 * which is what other devices follow.
 */
export function useChooseTheme(): (themeId: string) => void {
  const { setTheme } = useTheme();
  return useCallback(
    (themeId: string) => {
      setTheme(themeId);
      void syncThemeChoice(themeId);
    },
    [setTheme],
  );
}

async function syncThemeChoice(themeId: string): Promise<void> {
  const prefs = await getUserPreferences().catch(() => null);
  // A device-only profile must not be overridden by an account choice.
  const local = prefs?.storageMode === "local";
  await chooseThemeForAccount(local ? null : themeId).catch(() => {});
  // Older clients still read the profile field.
  if (prefs?.storageMode === "cloud") {
    await saveUserPreferences({ theme: themeId }).catch(() => {});
  }
}

let accentTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Picks an accent color over the theme (null for the theme's own): shown
 * now and kept in this browser, and saved to a synced profile like 26.12
 * did. Saves wait a moment, since a color picker sends every step.
 */
export function chooseAccent(accent: string | null): void {
  setAccent(accent, true);
  clearTimeout(accentTimer);
  accentTimer = setTimeout(() => void syncAccent(accent), 600);
}

async function syncAccent(accent: string | null): Promise<void> {
  const prefs = await getUserPreferences().catch(() => null);
  if (prefs?.storageMode !== "cloud") return;
  await saveUserPreferences({ accentColor: accent }).catch(() => {});
}

let fontTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Picks an interface font over the theme (null for the theme's own): shown
 * now, kept in this browser and saved to a synced profile. Saves wait a
 * moment, since a text box sends every key.
 */
export function chooseUiFont(font: string | null): void {
  setUiFont(font, true);
  clearTimeout(fontTimer);
  fontTimer = setTimeout(() => void syncUiFont(font), 600);
}

async function syncUiFont(font: string | null): Promise<void> {
  const prefs = await getUserPreferences().catch(() => null);
  if (prefs?.storageMode !== "cloud") return;
  await saveUserPreferences({ uiFont: font ?? "" }).catch(() => {});
}
