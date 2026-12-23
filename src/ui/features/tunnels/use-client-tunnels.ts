import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHosts, useToast, useTranslation } from "@/app-api";
import type {
  C2STunnelPreset,
  TunnelConnection,
  TunnelStatus,
} from "../../../types/tunnels/types";
import { clientTunnelName } from "../../../types/tunnels/tunnel-naming";
import {
  createC2STunnelPreset,
  deleteC2STunnelPreset,
  getC2STunnelPresets,
  updateC2STunnelPreset,
} from "./api";
import { apiErrorMessage } from "@/lib/error-message";
import {
  normalizeClientTunnel,
  stripClientTunnelDiagnostics,
  type ClientTunnel,
} from "./c2s-tunnel-config-utils";
import {
  getLocalConfig,
  getLocalPresetDefaultName,
  getLocalStatuses,
  localC2SAvailable,
  onLocalStatuses,
  saveLocalConfig,
  startLocalTunnel,
  stopLocalTunnel,
  testLocalTunnel,
} from "./c2s-local-api";
import { clientTunnelProblem } from "./tunnel-model";

const EXPIRED_CODES = new Set(["REMOTE_SESSION_EXPIRED", "SESSION_EXPIRED"]);
const EXPIRED_TEXT = new Set([
  "Termix session expired. Please log in again.",
  "Remote Termix session expired. Reconnect Remote Sync and try again.",
  "Authentication required",
]);

export function isExpiredSession(result: {
  code?: string;
  error?: string;
}): boolean {
  return (
    EXPIRED_CODES.has(result.code ?? "") || EXPIRED_TEXT.has(result.error ?? "")
  );
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export interface ClientTunnels {
  /** False outside the desktop app; everything else is then empty. */
  available: boolean;
  loaded: boolean;
  tunnels: ClientTunnel[];
  statuses: Record<string, TunnelStatus>;
  busy: Record<string, boolean>;
  /** Saves the whole list. Throws with a readable message. */
  save: (next: ClientTunnel[]) => Promise<void>;
  start: (index: number) => Promise<void>;
  stop: (index: number) => Promise<void>;
  test: (index: number) => Promise<void>;
  presets: C2STunnelPreset[];
  defaultSetName: string;
  saveSet: (name: string) => Promise<void>;
  loadSet: (preset: C2STunnelPreset) => Promise<void>;
  renameSet: (preset: C2STunnelPreset, name: string) => Promise<void>;
  deleteSet: (preset: C2STunnelPreset) => Promise<void>;
}

/** The desktop app's own tunnels, their live state and the saved sets. */
export function useClientTunnels(): ClientTunnels {
  const { t } = useTranslation();
  const toast = useToast();
  const available = localC2SAvailable();
  const { hosts, loaded: hostsLoaded } = useHosts();
  const hostsRef = useRef(hosts);
  hostsRef.current = hosts;
  const [tunnels, setTunnels] = useState<ClientTunnel[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [statuses, setStatuses] = useState<Record<string, TunnelStatus>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [presets, setPresets] = useState<C2STunnelPreset[]>([]);
  const [defaultSetName, setDefaultSetName] = useState("");
  const shownErrors = useRef<Record<string, string>>({});

  /** Fills in the host id and name from the host list, matched by sync id first. */
  const withHost = useCallback((tunnel: Partial<ClientTunnel>) => {
    const normalized = normalizeClientTunnel(tunnel);
    const host = hostsRef.current.find((item) =>
      normalized.sourceHostSyncId
        ? item.syncId === normalized.sourceHostSyncId
        : Number(item.id) === normalized.sourceHostId,
    );
    if (!host) return normalized;
    return normalizeClientTunnel({
      ...normalized,
      sourceHostId: Number(host.id),
      sourceHostSyncId:
        (host.syncId as string | undefined) || normalized.sourceHostSyncId,
      sourceHostName: host.name || normalized.sourceHostName,
      endpointHost: host.name || normalized.endpointHost,
    });
  }, []);

  const refreshPresets = useCallback(async () => {
    const list = await getC2STunnelPresets();
    setPresets([...list].sort((a, b) => a.name.localeCompare(b.name)));
  }, []);

  useEffect(() => {
    if (!available || !hostsLoaded) return;
    let alive = true;
    void (async () => {
      try {
        const [config, name] = await Promise.all([
          getLocalConfig(),
          getLocalPresetDefaultName(),
        ]);
        if (!alive) return;
        setTunnels(
          (config as TunnelConnection[])
            .filter((tunnel) => tunnel.scope === "c2s")
            .map(withHost),
        );
        setDefaultSetName(name);
      } catch {
        /* An empty list is shown. */
      } finally {
        if (alive) setLoaded(true);
      }
      await refreshPresets().catch(() => setPresets([]));
    })();
    return () => {
      alive = false;
    };
  }, [available, hostsLoaded, withHost, refreshPresets]);

  useEffect(() => {
    if (!available) return;
    getLocalStatuses()
      .then((next) => setStatuses(next as Record<string, TunnelStatus>))
      .catch(() => {});
    return onLocalStatuses((next) =>
      setStatuses(next as Record<string, TunnelStatus>),
    );
  }, [available]);

  // A tunnel that fails on its own says why once.
  useEffect(() => {
    for (const [name, status] of Object.entries(statuses)) {
      const value = status.status?.toUpperCase();
      const reason = status.reason ?? "";
      const failed =
        value === "ERROR" || value === "FAILED" || !!status.errorType;
      if (!failed || !reason || shownErrors.current[name] === reason) continue;
      shownErrors.current[name] = reason;
      if (isExpiredSession({ error: reason }))
        toast.warning(t("tunnels.remoteSessionExpired"));
      else toast.error(reason);
    }
  }, [statuses, t, toast]);

  const persist = useCallback(
    async (next: ClientTunnel[]) => {
      const list = next.map(withHost);
      const problem = clientTunnelProblem(list);
      if (problem) throw new Error(t(problem.key, problem.values));
      const result = await saveLocalConfig(list);
      if (!result.success)
        throw new Error(result.error || t("tunnels.localSaveError"));
      setTunnels(list);
    },
    [t, withHost],
  );

  const mark = (index: number, patch: Partial<ClientTunnel>) =>
    setTunnels((current) =>
      current.map((tunnel, i) =>
        i === index ? normalizeClientTunnel({ ...tunnel, ...patch }) : tunnel,
      ),
    );

  const act = useCallback(
    async (
      index: number,
      run: (tunnel: ClientTunnel, name: string) => Promise<unknown>,
    ) => {
      const tunnel = tunnels[index];
      if (!tunnel) return;
      const name = clientTunnelName(tunnel, index);
      setBusy((current) => ({ ...current, [name]: true }));
      try {
        await run(withHost(tunnel), name);
      } catch (error) {
        const text = message(error, t("tunnels.manualControlError"));
        mark(index, { lastError: text });
        toast.error(text);
      } finally {
        setBusy((current) => ({ ...current, [name]: false }));
      }
    },
    [t, toast, tunnels, withHost],
  );

  const checked = useCallback(
    (tunnel: ClientTunnel) => {
      const problem = clientTunnelProblem([tunnel]);
      if (problem) throw new Error(t(problem.key, problem.values));
    },
    [t],
  );

  const start = useCallback(
    (index: number) =>
      act(index, async (tunnel, name) => {
        checked(tunnel);
        const result = await startLocalTunnel({ ...tunnel, name }, index);
        if (!result.success) {
          if (isExpiredSession(result)) {
            toast.warning(t("tunnels.remoteSessionExpired"));
            return;
          }
          throw new Error(result.error || t("tunnels.manualControlError"));
        }
        setStatuses((await getLocalStatuses()) as Record<string, TunnelStatus>);
        mark(index, { lastStartedAt: new Date().toISOString(), lastError: "" });
      }),
    [act, checked, t, toast],
  );

  const stop = useCallback(
    (index: number) =>
      act(index, async (_tunnel, name) => {
        const result = await stopLocalTunnel(name);
        if (!result.success)
          throw new Error(result.error || t("tunnels.manualControlError"));
        setStatuses((await getLocalStatuses()) as Record<string, TunnelStatus>);
      }),
    [act, t],
  );

  const test = useCallback(
    (index: number) =>
      act(index, async (tunnel, name) => {
        checked(tunnel);
        const result = await testLocalTunnel({ ...tunnel, name }, index);
        if (!result.success) {
          if (isExpiredSession(result)) {
            toast.warning(t("tunnels.remoteSessionExpired"));
            return;
          }
          throw new Error(result.error || t("tunnels.tunnelTestFailed"));
        }
        mark(index, { lastTestedAt: new Date().toISOString(), lastError: "" });
        toast.success(t("tunnels.tunnelTestSucceeded"));
      }),
    [act, checked, t, toast],
  );

  const saveSet = useCallback(
    async (name: string) => {
      try {
        await persist(tunnels);
        await createC2STunnelPreset({
          name: name.trim(),
          config: tunnels.map(withHost).map(stripClientTunnelDiagnostics),
        });
        await refreshPresets();
        toast.success(t("profile.c2sPresetSaved"));
      } catch (error) {
        toast.error(
          apiErrorMessage(error, message(error, t("tunnels.localSaveError"))),
        );
      }
    },
    [persist, refreshPresets, t, toast, tunnels, withHost],
  );

  const loadSet = useCallback(
    async (preset: C2STunnelPreset) => {
      try {
        await persist(preset.config.map(normalizeClientTunnel));
        toast.success(t("profile.c2sPresetLoaded"));
      } catch (error) {
        toast.error(message(error, t("profile.c2sPresetLoadError")));
      }
    },
    [persist, t, toast],
  );

  const renameSet = useCallback(
    async (preset: C2STunnelPreset, name: string) => {
      try {
        await updateC2STunnelPreset(preset.id, { name: name.trim() });
        await refreshPresets();
      } catch (error) {
        toast.error(apiErrorMessage(error, t("profile.c2sPresetRenameError")));
      }
    },
    [refreshPresets, t, toast],
  );

  const deleteSet = useCallback(
    async (preset: C2STunnelPreset) => {
      try {
        await deleteC2STunnelPreset(preset.id);
        await refreshPresets();
      } catch (error) {
        toast.error(apiErrorMessage(error, t("profile.c2sPresetDeleteError")));
      }
    },
    [refreshPresets, t, toast],
  );

  return useMemo(
    () => ({
      available,
      loaded: available ? loaded : true,
      tunnels,
      statuses,
      busy,
      save: persist,
      start,
      stop,
      test,
      presets,
      defaultSetName,
      saveSet,
      loadSet,
      renameSet,
      deleteSet,
    }),
    [
      available,
      loaded,
      tunnels,
      statuses,
      busy,
      persist,
      start,
      stop,
      test,
      presets,
      defaultSetName,
      saveSet,
      loadSet,
      renameSet,
      deleteSet,
    ],
  );
}
