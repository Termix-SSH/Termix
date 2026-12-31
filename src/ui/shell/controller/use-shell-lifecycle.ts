import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import type { FontSizeId, ThemeId } from "@/types/ui-types";
import { resetPermissionsCache } from "@/hooks/use-permissions";
import { applyAccentColor, applyFontSize } from "@/theme/saved-choices";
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

/** Applies a cloud-synced profile to this browser. */
export function applyCloudPreferences(
  prefs: UserPreferences,
  setTheme: (theme: ThemeId) => void,
  currentLanguage: string,
  loginLanguage: string | null,
) {
  // Persist the current browser values before overwriting, so any tab can restore them
  if (!localStorage.getItem("termix-local-snapshot")) {
    const snap: Record<string, string | null> = {
      __theme: localStorage.getItem("termix-theme"),
    };
    for (const key of SNAPSHOT_KEYS) snap[key] = localStorage.getItem(key);
    localStorage.setItem("termix-local-snapshot", JSON.stringify(snap));
  }
  // The account's own pick wins over the older profile field.
  const cloudTheme = prefs.themeId ?? prefs.theme;
  if (cloudTheme) setTheme(cloudTheme as ThemeId);
  if (prefs.fontSize) applyFontSize(prefs.fontSize as FontSizeId);
  // The synced profile says the accent, also when it was cleared.
  if (prefs.accentColor !== undefined) {
    if (prefs.accentColor)
      localStorage.setItem("termix-accent", prefs.accentColor);
    else localStorage.removeItem("termix-accent");
    applyAccentColor(prefs.accentColor);
  }
  // Same for the interface font. Empty means the theme's own, null means
  // the profile never set one and this browser keeps what it has.
  if (prefs.uiFont !== undefined && prefs.uiFont !== null) {
    setUiFont(prefs.uiFont || null, true);
  }
  if (prefs.dateFormat) setDateFormatPrefs(parseDateFormat(prefs.dateFormat));
  const preferredLanguage = loginLanguage ?? prefs.language;
  if (preferredLanguage && preferredLanguage !== currentLanguage) {
    void changeAppLanguage(preferredLanguage);
  }
  if (loginLanguage && loginLanguage !== prefs.language) {
    void saveUserPreferences({ language: loginLanguage });
  }
  if (
    prefs.commandPaletteEnabled !== null &&
    prefs.commandPaletteEnabled !== undefined
  )
    localStorage.setItem(
      "commandPaletteShortcutEnabled",
      String(prefs.commandPaletteEnabled),
    );
  if (prefs.showHostTags !== null && prefs.showHostTags !== undefined) {
    localStorage.setItem("showHostTags", String(prefs.showHostTags));
    window.dispatchEvent(new CustomEvent("showHostTagsChanged"));
  }
  if (prefs.hostTrayOnClick !== null && prefs.hostTrayOnClick !== undefined)
    localStorage.setItem("hostTrayOnClick", String(prefs.hostTrayOnClick));
  if (prefs.pinAppRail !== null && prefs.pinAppRail !== undefined) {
    localStorage.setItem("pinAppRail", String(prefs.pinAppRail));
    window.dispatchEvent(new Event("pinAppRailChanged"));
  }
  if (
    prefs.expandAppRailOnHover !== null &&
    prefs.expandAppRailOnHover !== undefined
  ) {
    localStorage.setItem(
      "expandAppRailOnHover",
      String(prefs.expandAppRailOnHover),
    );
    window.dispatchEvent(new Event("expandAppRailOnHoverChanged"));
  }
  if (
    prefs.disableUpdateCheck !== null &&
    prefs.disableUpdateCheck !== undefined
  )
    localStorage.setItem(
      "disableUpdateCheck",
      String(prefs.disableUpdateCheck),
    );
  if (prefs.confirmTabClose !== null && prefs.confirmTabClose !== undefined)
    localStorage.setItem("confirmTabClose", String(prefs.confirmTabClose));
  if (prefs.hiddenRailTabs !== null && prefs.hiddenRailTabs !== undefined) {
    localStorage.setItem("hiddenRailTabs", prefs.hiddenRailTabs);
    window.dispatchEvent(new CustomEvent("hiddenRailTabsChanged"));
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
      toast.success(t("common.backendReconnected"), { duration: 8000 });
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
