import { runVisibleInterval } from "@/lib/visible-interval";
import { getActiveSessions } from "@/api/open-tabs-api";
import { useEffect, useMemo, useState } from "react";
import { appendTile } from "@/components/card-grid/layout";
import { useUiPreferencesContext } from "@/contexts/ui-preferences";
import { credentialsChanged } from "@/lib/change-events";
import { getUserInfo } from "@/api/auth-api";
import {
  getUptime,
  getRecentActivity,
  type RecentActivityItem,
} from "@/api/dashboard-api";
import {
  getVersionInfo,
  getDatabaseHealth,
  releaseUrlFrom,
} from "@/api/system-status-api";
import { getCredentials } from "@/api/credentials-api";
import { isElectron } from "@/lib/electron";
import { useServerStatus } from "@/lib/server-status";
import { useShellHosts } from "@/registry/shell-bridge";
import { withLiveHostStatus } from "@/sidebar/live-host-status";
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

/** What the core cards show, read each time the page comes into view. */
export function useDashboardData(isVisible: boolean) {
  const { hosts: savedHosts, loaded: hostsLoaded } = useShellHosts();
  const { statuses, getStatus } = useServerStatus();
  const hosts = useMemo(
    () => withLiveHostStatus(savedHosts, getStatus),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- statuses changes when a host status changes
    [savedHosts, statuses, getStatus],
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
  const [activityFailed, setActivityFailed] = useState(false);
  // Cards show a loading state until their first answer, ok or not.
  const [loaded, setLoaded] = useState({
    activity: false,
    fleet: false,
  });
  const markLoaded = (key: "activity" | "fleet") =>
    setLoaded((prev) => (prev[key] ? prev : { ...prev, [key]: true }));

  useEffect(() => {
    if (!isVisible) return;
    let mounted = true;
    const patch = (next: Partial<ServerFacts>) => {
      if (mounted) setServer((prev) => ({ ...prev, ...next }));
    };
    const loadTerminals = () =>
      getActiveSessions()
        .then((sessions) => patch({ activeTerminals: sessions.length }))
        .catch(() => {});
    const terminals = loadTerminals();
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
        if (!mounted) return;
        setActivity(items);
        setActivityFailed(false);
      })
      .catch(() => {
        if (mounted) setActivityFailed(true);
      })
      .finally(() => {
        if (mounted) markLoaded("activity");
      });
    const loadCredentials = () =>
      getCredentials()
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
    const credentials = loadCredentials();
    // A sync or an import brings some while this is open.
    const stopCredentials = credentialsChanged.subscribe(
      () => void loadCredentials(),
    );
    void Promise.all([terminals, uptime, version, database, credentials]).then(
      () => {
        if (mounted) markLoaded("fleet");
      },
    );
    const stopPolling = runVisibleInterval(() => void loadTerminals(), 30_000);
    return () => {
      mounted = false;
      stopPolling();
      stopCredentials();
    };
  }, [isVisible]);

  return {
    hosts,
    isAdmin,
    server,
    credentialCount,
    activity,
    activityFailed,
    setActivity,
    loaded: { ...loaded, hosts: hostsLoaded },
  };
}
