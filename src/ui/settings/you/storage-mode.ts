import { getUserPreferences, saveUserPreferences } from "@/api/open-tabs-api";
import { applyFontSize } from "@/lib/theme";
import { changeAppLanguage, normalizeLanguageCode } from "@/i18n/i18n";
import { clearLocalAdaptivePreferences } from "@/lib/local-adaptive-preferences";
import type { FontSizeId } from "@/types/ui-types";

export type StorageMode = "local" | "cloud";

const SNAPSHOT = "termix-local-snapshot";

/** Browser values kept aside while the account copy is in use. */
export const SNAPSHOT_KEYS = [
  "termix-font-size",
  "i18nextLng",
  "commandPaletteShortcutEnabled",
  "disableUpdateCheck",
  "confirmTabClose",
  "uiPreferences",
  "dashboardTab.slots",
  "dashboardTab.grid",
  "dashboardTab.mainWidthPct",
];

function setFlag(key: string, value: boolean | null | undefined) {
  if (value != null) localStorage.setItem(key, String(value));
}

/**
 * Switches where personal settings live. Going to the account keeps the
 * browser values aside and loads the account copy; going back puts the
 * browser values back.
 */
export async function switchStorageMode(mode: StorageMode): Promise<void> {
  if (mode === "cloud") {
    const snapshot: Record<string, string | null> = {};
    for (const key of SNAPSHOT_KEYS) snapshot[key] = localStorage.getItem(key);
    localStorage.setItem(SNAPSHOT, JSON.stringify(snapshot));
    try {
      const prefs = await getUserPreferences();
      if (prefs.fontSize) {
        localStorage.setItem("termix-font-size", prefs.fontSize);
        applyFontSize(prefs.fontSize as FontSizeId);
      }
      if (prefs.language) await changeAppLanguage(prefs.language);
      setFlag("commandPaletteShortcutEnabled", prefs.commandPaletteEnabled);
      setFlag("disableUpdateCheck", prefs.disableUpdateCheck);
      setFlag("confirmTabClose", prefs.confirmTabClose);
    } catch {
      // Keep what is on screen.
    }
  } else {
    restoreSnapshot();
  }
  await saveUserPreferences({ storageMode: mode }).catch(() => {});
}

function restoreSnapshot() {
  let snapshot: Record<string, string | null> = {};
  try {
    snapshot = JSON.parse(localStorage.getItem(SNAPSHOT) ?? "{}");
  } catch {
    snapshot = {};
  }
  for (const key of SNAPSHOT_KEYS) {
    if (!(key in snapshot)) continue;
    const value = snapshot[key];
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }
  applyFontSize(
    (localStorage.getItem("termix-font-size") as FontSizeId) || "md",
  );
  void changeAppLanguage(
    normalizeLanguageCode(localStorage.getItem("i18nextLng")),
  ).catch(() => {});
  localStorage.removeItem(SNAPSHOT);
}

/** Puts this browser's personal settings back to how they start. */
export function resetLocalSettings(mode: StorageMode): void {
  clearLocalAdaptivePreferences();
  applyFontSize("md");
  localStorage.setItem("termix-font-size", "md");
  void changeAppLanguage("en").catch(() => {});
  localStorage.setItem("commandPaletteShortcutEnabled", "true");
  localStorage.setItem("disableUpdateCheck", "false");
  localStorage.setItem("confirmTabClose", "false");
  localStorage.removeItem(SNAPSHOT);
  if (mode === "cloud") {
    void saveUserPreferences({
      fontSize: "md",
      language: "en",
      commandPaletteEnabled: true,
      disableUpdateCheck: false,
      confirmTabClose: false,
    }).catch(() => {});
  }
}
