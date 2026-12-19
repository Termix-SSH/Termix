import { getActiveSessions } from "@/api/open-tabs-api";
import { useEffect, useMemo, useState } from "react";
import { appendTile } from "@/components/card-grid/layout";
import { useUiPreferencesContext } from "@/contexts/UiPreferencesContext";
import { getSSHHosts, releaseUrlFrom, getUserInfo } from "@/main-axios";
import {
  getUptime,
  getRecentActivity,
  type RecentActivityItem,
} from "@/api/dashboard-api";
import { getVersionInfo, getDatabaseHealth } from "@/api/system-status-api";
import { getCredentials } from "@/api/credentials-api";
import { isElectron } from "@/lib/electron";
import { useServerStatus } from "@/lib/ServerStatusContext";
import { sshHostToHost } from "@/sidebar/HostManagerData";
import { withLiveHostStatus } from "@/features/classic-layout/sidebar/live-host-status";
import { type Host } from "@/types/ui-types";
import type { ServerFacts } from "./core-cards";
import type { GridCard } from "./dashboard-layout";

/** A new card at the bottom of the grid; the grid settles it upward. */
export function placeNew(
  cards: GridCard[],
  card: { key: string; id: string; w: number; h: number | null },
): GridCard {
  const next = appendTile(
    cards.map((entry) => ({
      id: entry.key,
      x: entry.x,
      y: entry.y,
      w: entry.w,
      h: entry.h,
    })),
    { id: card.key, w: card.w, h: card.h },
  );
  const placed = next[next.length - 1];
  return {
    key: card.key,
    id: card.id,
    x: placed.x,
    y: placed.y,
    w: placed.w,
    h: placed.h ?? null,
  };
}

// Saved dashboards have always lived in the classic layout's preferences.
const SAVED_UNDER = "classic-layout";

export function useDashboardPrefs() {
  const ctx = useUiPreferencesContext();
  const values = (ctx?.resolvePlugin(SAVED_UNDER, undefined) ?? {}) as {
    dashboardSlots?: string[];
    dashboardGrid?: string[];
  };
  return {
    layoutPrefs: {
      values,
      set: (key: string, value: unknown) =>
        ctx?.setPluginOverride(SAVED_UNDER, key, value),
    },
    prefsLoaded: ctx?.loaded ?? true,
  };
}

/** What the core cards show, read once and kept fresh while visible. */
export function useDashboardData(isVisible: boolean) {
  const [configHosts, setHosts] = useState<Host[]>([]);
  const { statuses, getStatus } = useServerStatus();
  const hosts = useMemo(
    () => withLiveHostStatus(configHosts, getStatus),
    // statuses changes identity whenever a host's status changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [configHosts, statuses, getStatus],
  );
  const [isAdmin, setIsAdmin] = useState(false);
  const [server, setServer] = useState<ServerFacts>({
    version: "",
    versionStatus: "up_to_date",
    releaseUrl: "",
    uptime: "",
    database: "healthy",
  });
  const [credentialCount, setCredentialCount] = useState(0);
  const [activity, setActivity] = useState<RecentActivityItem[]>([]);
  // Cards show a loading state until their first answer, ok or not.
  const [loaded, setLoaded] = useState({
    hosts: false,
    activity: false,
    fleet: false,
  });
  const markLoaded = (key: "hosts" | "activity" | "fleet") =>
    setLoaded((prev) => (prev[key] ? prev : { ...prev, [key]: true }));

  useEffect(() => {
    let mounted = true;
    const patch = (next: Partial<ServerFacts>) => {
      if (mounted) setServer((prev) => ({ ...prev, ...next }));
    };
    const loadHosts = () =>
      getSSHHosts()
        .catch(() => [])
        .then((raw) => {
          if (!mounted) return;
          setHosts(raw.map(sshHostToHost));
          markLoaded("hosts");
        });
    const refresh = () => {
      void loadHosts();
      return getActiveSessions()
        .then((sessions) => patch({ activeTerminals: sessions.length }))
        .catch(() => {});
    };
    const terminals = refresh();
    getUserInfo()
      .then((info) => {
        // A desktop on its own has one implicit user and nothing to
        // administer; linked, it is an admin when the server account is.
        if (mounted)
          setIsAdmin(isElectron() ? !!info.linked?.isAdmin : !!info.is_admin);
      })
      .catch(() => {});
    const uptime = getUptime()
      .then((u) => patch({ uptime: u.formatted }))
      .catch(() => {});
    const version = getVersionInfo()
      .then((info) =>
        patch({
          version: info.localVersion ?? "",
          versionStatus: info.status ?? "unknown",
          releaseUrl: releaseUrlFrom(info),
        }),
      )
      .catch(() => {});
    const database = getDatabaseHealth()
      .then((health) =>
        patch({
          database:
            health.status === "ok" || health.status === "healthy"
              ? "healthy"
              : "error",
        }),
      )
      .catch(() => patch({ database: "error" }));
    getRecentActivity(50)
      .then((items) => {
        if (mounted) setActivity(items);
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) markLoaded("activity");
      });
    const credentials = getCredentials()
      .then((res) => {
        if (!mounted) return;
        setCredentialCount(
          Array.isArray(res)
            ? res.length
            : Array.isArray(res?.credentials)
              ? res.credentials.length
              : 0,
        );
      })
      .catch(() => {});
    void Promise.all([terminals, uptime, version, database, credentials]).then(
      () => {
        if (mounted) markLoaded("fleet");
      },
    );
    if (!isVisible)
      return () => {
        mounted = false;
      };
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden") refresh();
    }, 30000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [isVisible]);

  return {
    hosts,
    isAdmin,
    server,
    credentialCount,
    activity,
    setActivity,
    loaded,
  };
}
