import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import type { FontSizeId, ThemeId } from "@/types/ui-types";
import { resetPermissionsCache } from "@/hooks/use-permissions";
import { applyFontSize } from "@/theme/saved-choices";
import { setAccent } from "@/theme/accent";
import { setUiFont } from "@/theme/ui-font";
import { useTheme } from "@/look/use-theme";
import { getUserInfo } from "@/api/auth-api";
import {
  getUserPreferences,
  saveUserPreferences,
  type UserPreferences,
} from "@/api/open-tabs-api";
import { dbHealthMonitor } from "@/lib/db-health-monitor";
import { isElectron } from "@/lib/electron";
import { changeAppLanguage, consumeLoginLanguage } from "@/i18n/i18n";
import {
  requestFromLegacyEvent,
  requestManage,
} from "@/manage/manage-requests";
import { deviceTimeZone, setDateFormatPrefs } from "@/lib/format";
import { parseDateFormat } from "@/types/date-format";

const RESTORED_TOAST = "db-connection-restored";

/** Keys a cloud-synced profile overwrites, snapshotted first so they can come back. */
const SNAPSHOT_KEYS = [
  "termix-accent",
  "termix-font-size",
  "termix-ui-font",
  "i18nextLng",
  "termix-date-format",
  "commandPaletteShortcutEnabled",
  "showHostTags",
  "hostTrayOnClick",
  "pinAppRail",
  "expandAppRailOnHover",
  "disableUpdateCheck",
  "confirmTabClose",
  "hiddenRailTabs",
];

/** The current browser values, kept once so they can be restored. */
function snapshotLocalValues() {
  if (localStorage.getItem("termix-local-snapshot")) return;
  const snap: Record<string, string | null> = {
    __theme: localStorage.getItem("termix-theme"),
  };
  for (const key of SNAPSHOT_KEYS) snap[key] = localStorage.getItem(key);
  localStorage.setItem("termix-local-snapshot", JSON.stringify(snap));
}

function applyLook(prefs: UserPreferences, setTheme: (theme: ThemeId) => void) {
  // The account's own pick wins over the older profile field.
  const cloudTheme = prefs.themeId ?? prefs.theme;
  if (cloudTheme) setTheme(cloudTheme as ThemeId);
  if (prefs.fontSize) applyFontSize(prefs.fontSize as FontSizeId);
  // The synced profile says the accent, also when it was cleared.
  if (prefs.accentColor !== undefined) {
    if (prefs.accentColor)
      localStorage.setItem("termix-accent", prefs.accentColor);
    else localStorage.removeItem("termix-accent");
    setAccent(prefs.accentColor);
  }
  // Same for the interface font. Empty means the theme's own, null means
  // the profile never set one and this browser keeps what it has.
  if (prefs.uiFont !== undefined && prefs.uiFont !== null) {
    setUiFont(prefs.uiFont || null, true);
  }
  if (prefs.dateFormat) setDateFormatPrefs(parseDateFormat(prefs.dateFormat));
}

function applyLanguage(
  prefs: UserPreferences,
  currentLanguage: string,
  loginLanguage: string | null,
) {
  const preferredLanguage = loginLanguage ?? prefs.language;
  if (preferredLanguage && preferredLanguage !== currentLanguage) {
    void changeAppLanguage(preferredLanguage);
  }
  if (loginLanguage && loginLanguage !== prefs.language) {
    void saveUserPreferences({ language: loginLanguage });
  }
}

/** Profile fields kept in localStorage, with the event that says so. */
const SYNCED_VALUES: [keyof UserPreferences, string, string?][] = [
  ["commandPaletteEnabled", "commandPaletteShortcutEnabled"],
  ["showHostTags", "showHostTags", "showHostTagsChanged"],
  ["hostTrayOnClick", "hostTrayOnClick"],
  ["pinAppRail", "pinAppRail", "pinAppRailChanged"],
  [
    "expandAppRailOnHover",
    "expandAppRailOnHover",
    "expandAppRailOnHoverChanged",
  ],
  ["disableUpdateCheck", "disableUpdateCheck"],
  ["confirmTabClose", "confirmTabClose"],
  ["hiddenRailTabs", "hiddenRailTabs", "hiddenRailTabsChanged"],
];

/** Applies a cloud-synced profile to this browser. */
export function applyCloudPreferences(
  prefs: UserPreferences,
  setTheme: (theme: ThemeId) => void,
  currentLanguage: string,
  loginLanguage: string | null,
) {
  // Persist the current browser values before overwriting, so any tab can restore them
  snapshotLocalValues();
  applyLook(prefs, setTheme);
  applyLanguage(prefs, currentLanguage, loginLanguage);
  for (const [field, key, event] of SYNCED_VALUES) {
    const value = prefs[field];
    if (value === null || value === undefined) continue;
    localStorage.setItem(key, String(value));
    if (event) window.dispatchEvent(new CustomEvent(event));
  }
}

/**
 * Keeps the zone of the device in use in the profile, for dates in what the
 * server sends. The person's own picks stay as they are.
 */
function reportTimeZone(prefs: UserPreferences) {
  const saved = parseDateFormat(prefs.dateFormat);
  const seenZone = deviceTimeZone();
  if (saved.seenZone === seenZone) return;
  void saveUserPreferences({
    dateFormat: JSON.stringify({ ...saved, seenZone }),
  }).catch(() => {});
}

/**
 * A desktop app with no linked account has nowhere to sync to, so a saved
 * "cloud" mode is stale there. It falls back to this device and is saved so.
 */
export async function resolveStorageMode(
  prefs: UserPreferences,
): Promise<UserPreferences> {
  if (prefs.storageMode !== "cloud" || !isElectron()) return prefs;
  const info = await getUserInfo().catch(() => null);
  if (!info || info.linked) return prefs;
  void saveUserPreferences({ storageMode: "local" }).catch(() => {});
  return { ...prefs, storageMode: "local" };
}

/** Who is signed in and what the shell does around the tabs: prefs, health, logout. */
export function useShellLifecycle({
  onLogout,
}: {
  onLogout: (options?: { manual?: boolean }) => void;
}) {
  const { t, i18n } = useTranslation();
  const { setTheme } = useTheme();
  const [userPrefs, setUserPrefs] = useState<UserPreferences>({
    reopenTabsOnLogin: false,
  });
  const [userPrefsLoaded, setUserPrefsLoaded] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isAppFullscreen, setIsAppFullscreen] = useState(
    () => !!document.fullscreenElement,
  );

  // Older events that ask to add or edit a host, a credential or host
  // defaults become a request; the shell controller opens the right page.
  useEffect(() => {
    const names = [
      "host-manager:add-host",
      "host-manager:edit-host",
      "host-manager:add-credential",
      "host-manager:show-credentials",
      "host-manager:edit-defaults",
      "termix:open-host-defaults",
    ];
    const handler = (e: Event) => {
      const request = requestFromLegacyEvent(e.type, (e as CustomEvent).detail);
      if (request) requestManage(request);
    };
    for (const name of names) window.addEventListener(name, handler);
    return () => {
      for (const name of names) window.removeEventListener(name, handler);
    };
  }, []);

  useEffect(() => {
    getUserInfo()
      .then((info) => setIsAdmin(info.is_admin))
      .catch(() => setIsAdmin(false));
  }, []);

  const toggleAppFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }

      if (!document.fullscreenEnabled) {
        toast.error(t("nav.fullscreenUnsupported"));
        return;
      }

      await document.documentElement.requestFullscreen();
    } catch {
      toast.error(t("nav.fullscreenFailed"));
    }
  }, [t]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsAppFullscreen(!!document.fullscreenElement);
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  useEffect(() => {
    const handle = (event: Event) => {
      const manual =
        event instanceof CustomEvent &&
        (event.detail as { manual?: boolean } | undefined)?.manual === true;
      // Drop the cached grants so the next user never inherits them.
      resetPermissionsCache();
      onLogout(manual ? { manual: true } : undefined);
    };
    window.addEventListener("termix:logout", handle);
    return () => window.removeEventListener("termix:logout", handle);
  }, [onLogout]);

  useEffect(() => {
    const handleSessionExpired = () => onLogout();
    dbHealthMonitor.on("session-expired", handleSessionExpired);
    return () => dbHealthMonitor.off("session-expired", handleSessionExpired);
  }, [onLogout]);

  useEffect(() => {
    const handleDegraded = () => {
      toast.dismiss(RESTORED_TOAST);
      toast.loading(t("common.connectionDegraded"), {
        id: "db-connection-degraded",
        duration: Infinity,
        dismissible: false,
        action: {
          label: t("common.reload"),
          onClick: () => window.location.reload(),
        },
      });
    };

    const handleRestored = () => {
      toast.dismiss("db-connection-degraded");
      toast.success(t("common.backendReconnected"), {
        id: RESTORED_TOAST,
        duration: 8000,
      });
    };

    dbHealthMonitor.on("database-connection-degraded", handleDegraded);
    dbHealthMonitor.on("database-connection-degraded-cleared", handleRestored);

    return () => {
      dbHealthMonitor.off("database-connection-degraded", handleDegraded);
      dbHealthMonitor.off(
        "database-connection-degraded-cleared",
        handleRestored,
      );
    };
  }, [t]);

  useEffect(() => {
    getUserPreferences()
      .then(resolveStorageMode)
      .then((prefs) => {
        const loginLanguage = consumeLoginLanguage();
        setUserPrefs(prefs);
        reportTimeZone(prefs);
        if (prefs.storageMode === "cloud") {
          applyCloudPreferences(prefs, setTheme, i18n.language, loginLanguage);
        }
      })
      .catch(() => {})
      .finally(() => setUserPrefsLoaded(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- preferences load once, at sign in
  }, []);

  return {
    isAdmin,
    userPrefs,
    setUserPrefs,
    userPrefsLoaded,
    isAppFullscreen,
    toggleAppFullscreen,
  };
}
