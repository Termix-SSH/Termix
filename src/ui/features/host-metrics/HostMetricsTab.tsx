import { UpkeepMenu } from "./upkeep/UpkeepMenu";
import { WakeButton } from "@/features/wake-on-lan/WakeButton";
import { CheckButton } from "@/hosts/check/CheckButton";
import { CardSettingsContext } from "@/features/host-metrics/card-settings-context.js";
import { Button } from "@/components/button";
import { ComponentSlot } from "@/shell/ActionSlot";
import { PassphraseDialog } from "@/ssh/dialogs/PassphraseDialog";
import { ActionRow } from "@/components/pane";
import { SyncIcon } from "@/components/icons";
import { TOTPDialog } from "@/ssh/dialogs/TOTPDialog";
import { ConnectionLogProvider } from "@/components/connection/ConnectionLogContext";
import { useConnectionLog } from "@/components/connection/use-connection-log";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { connectionTarget } from "@/components/connection/connection-status";
import { runAdaptivePolling } from "@/lib/adaptive-polling";
import { readHostMetricsSettings } from "../../../types/host-metrics/stats-widgets.js";
import {
  defaultLayoutFromWidgets,
  type HostMetricsLayout,
} from "../../../types/host-metrics/host-metrics.js";
import type { ServerMetrics } from "../../../types/host-metrics/metrics.js";
import React from "react";
import { useHostMetricsApi } from "./host-metrics-api";

import {
  useTranslation,
  useSlotContributions,
  useConnectionRetry,
  useHost,
  useHostStatus,
  logActivity,
  usePluginUiPreferences,
  useSettings,
} from "@/app-api";
import { toast } from "sonner";
import { HistoryRangeProvider, HistoryRangeTabs } from "./cards/history-range";
import { useHostMetricsPreferences } from "./hooks/useHostMetricsPreferences";
import { HostMetricsGrid } from "./HostMetricsGrid";
import { emptyHistories, pushLive } from "./live-history";
import { LayoutTemplates } from "./LayoutTemplates";
import { DataTransfer } from "./DataTransfer";
import {
  handleLayoutHistoryKeyDown,
  type GridCardCatalogEntry,
} from "@/components/card-grid";
import { LayoutEditButtons } from "@/components/card-grid/LayoutEditButtons";
import {
  CARD_DEFINITIONS,
  IMPLEMENTED_CARD_IDS,
  getCardDefinition,
  cardWorksOn,
  definitionsFromSlot,
  defaultColSpanFor,
  defaultHeightFor,
  type MetricCardHistories,
} from "./cards";
import { appendGpuHistories } from "./cards/gpu-history";
import { metricsChangeKey } from "./metrics-change-key";
import {
  backgroundGraceMs,
  liveIntervalMs,
  mergeLive,
  useLiveMetrics,
} from "./live-metrics";

const HISTORY_LEN = 30;
/** About how long the host takes to answer for a card that was just added. */
const NEW_CARD_READ_MS = 3000;
const HEARTBEAT_MS = 30_000;
/** How long a live GPU reading keeps the slow poll out of the GPU sparklines. */
const LIVE_GPU_FRESH_MS = 10_000;

type ConnectionLogPayload = Parameters<
  ReturnType<typeof useConnectionLog>["addLog"]
>[0];
type ConnectionLogError = Error & {
  connectionLogs?: ConnectionLogPayload[];
};

interface HostConfig {
  id: number;
  name: string;
  ip: string;
  username: string;
  statusCheckEnabled?: boolean;
  pluginSettings?: Record<string, Record<string, unknown>>;
  authType?: string;
  port?: number;
  [key: string]: unknown;
}

interface HostMetricsProps {
  hostConfig?: HostConfig;
  title?: string;
  isVisible?: boolean;
  /** Opens the host editor from the connection screen. */
  onEditHost?: () => void;
  onOpenTerminal?: () => void;
  /** Closes the tab, when the person will not answer the sign in question. */
  onClose?: () => void;
}

const noticeFor = (show: boolean, title: string) => (show ? { title } : null);

function HostMetricsInner({
  hostConfig,
  isVisible = true,
  onEditHost,
  onOpenTerminal,
  onClose,
}: HostMetricsProps): React.ReactElement {
  const { t } = useTranslation();
  const metricsApi = useHostMetricsApi();
  const { addLog, clearLogs } = useConnectionLog();

  const [serverStatus, setServerStatus] = React.useState<"online" | "offline">(
    "offline",
  );
  const [metrics, setMetrics] = React.useState<ServerMetrics | null>(null);
  const [histories, setHistories] =
    React.useState<MetricCardHistories>(emptyHistories);
  const [currentHostConfig, setCurrentHostConfig] = React.useState(hostConfig);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [totpRequired, setTotpRequired] = React.useState(false);
  const [passphraseRequired, setPassphraseRequired] = React.useState(false);
  // No password saved, and this tab has nowhere to type one.
  const [loginMissing, setLoginMissing] = React.useState(false);
  const keyPasswordRef = React.useRef<string | undefined>(undefined);
  const [totpSessionId, setTotpSessionId] = React.useState<string | null>(null);
  const [totpPrompt, setTotpPrompt] = React.useState<string>("");
  const [isPageVisible, setIsPageVisible] = React.useState(!document.hidden);
  // Reconnecting after the page was in the background: the last cards stay up.
  const [resuming, setResuming] = React.useState(false);
  const backgroundedRef = React.useRef(false);
  const metricsRef = React.useRef(metrics);
  metricsRef.current = metrics;
  const [totpVerified, setTotpVerified] = React.useState(false);
  const [viewerSessionId, setViewerSessionId] = React.useState<string | null>(
    null,
  );

  const activityLoggedRef = React.useRef(false);
  const activityLoggingRef = React.useRef(false);

  const statsConfig = React.useMemo(() => {
    const settings = readHostMetricsSettings(
      currentHostConfig?.pluginSettings?.["host-metrics"],
    );
    return { ...settings, metricsInterval: settings.metricsInterval ?? 30 };
  }, [currentHostConfig?.pluginSettings]);
  const metricsEnabled = statsConfig.metricsEnabled !== false;
  const statusCheckEnabled = currentHostConfig?.statusCheckEnabled !== false;

  const hostId = currentHostConfig?.id ?? null;

  const { values: metricsPrefs } = usePluginUiPreferences<{
    columns: number;
  }>();

  const defaultLayout: HostMetricsLayout = React.useMemo(
    () =>
      defaultLayoutFromWidgets(
        statsConfig.enabledWidgets ?? [],
        metricsPrefs.columns,
      ),
    [statsConfig.enabledWidgets, metricsPrefs.columns],
  );
  const preferences = useHostMetricsPreferences(hostId, defaultLayout);
  const [templatesOpen, setTemplatesOpen] = React.useState(false);
  React.useEffect(() => setTemplatesOpen(false), [hostId]);
  const [transferOpen, setTransferOpen] = React.useState(false);
  const {
    layout: effectiveLayout,
    setLayout,
    undo,
    redo,
    canUndo,
    canRedo,
    isEditing: editMode,
    beginEditing,
    finishEditing,
    discardChanges,
  } = preferences;

  // Manager cards other plugins contribute (tailscale's, say), merged in next
  // to the ones this plugin ships. A contribution for a slot that never
  // arrives (its plugin is off) just never appears here.
  const managerContributions = useSlotContributions("host-metrics.managers");
  const pluginManagerDefs = React.useMemo(
    () => definitionsFromSlot(managerContributions),
    [managerContributions],
  );

  // Only render/keep cards that are implemented (metric cards in Phase A).
  const platform = metrics?.system?.platform;
  const visibleSlots = React.useMemo(
    () =>
      effectiveLayout.slots.filter(
        (s) =>
          getCardDefinition(s.id, pluginManagerDefs) &&
          cardWorksOn(s.id, platform),
      ),
    [effectiveLayout.slots, pluginManagerDefs, platform],
  );
  // Only what the cards show is read from the host.
  const needsKey = visibleSlots
    .map((slot) => slot.id)
    .sort()
    .join(",");
  const needsRef = React.useRef<string[]>([]);
  needsRef.current = needsKey ? needsKey.split(",") : [];
  // A stable object, so a metrics poll does not cancel a drag in progress.
  const gridLayout = React.useMemo(
    () => ({ ...effectiveLayout, slots: visibleSlots }),
    [effectiveLayout, visibleSlots],
  );

  const cardCatalog: GridCardCatalogEntry[] = React.useMemo(
    () => [
      ...IMPLEMENTED_CARD_IDS.filter((id) => cardWorksOn(id, platform)).map(
        (id) => ({
          id,
          label: t(CARD_DEFINITIONS[id].labelKey),
          defaultColSpan: defaultColSpanFor(id),
          defaultHeight: defaultHeightFor(id),
        }),
      ),
      ...Object.values(pluginManagerDefs).map((def) => ({
        id: def.id,
        label: t(def.labelKey),
        defaultColSpan: defaultColSpanFor(def.id),
        defaultHeight: defaultHeightFor(def.id),
      })),
    ],
    [t, pluginManagerDefs, platform],
  );

  const cardLabel = React.useCallback(
    (id: string) => {
      const def = getCardDefinition(id, pluginManagerDefs);
      return def ? t(def.labelKey) : id;
    },
    [t, pluginManagerDefs],
  );

  const live = useLiveMetrics(
    hostId,
    // The live readings come from /proc, so other systems only have the poll.
    isVisible &&
      isPageVisible &&
      serverStatus === "online" &&
      !!metrics &&
      !["windows", "darwin", "freebsd"].includes(platform ?? ""),
    liveIntervalMs(useSettings("user").values.liveInterval),
  );
  const liveMetrics = React.useMemo(
    () => mergeLive(metrics, live),
    [metrics, live],
  );
  // The live charts follow every reading, live ones included.
  React.useEffect(() => {
    if (liveMetrics) setHistories((prev) => pushLive(prev, liveMetrics));
  }, [liveMetrics]);
  // GPU sparklines follow the live stream once it carries GPU readings, one
  // point per reading, and the slow poll stops adding to them meanwhile.
  const liveGpuAtRef = React.useRef(0);
  const liveGpu = live?.gpu?.gpus.length ? live.gpu : null;
  const liveGpuAt = liveGpu ? (live?.gpuAt ?? 0) : 0;
  React.useEffect(() => {
    if (!liveGpu || !liveGpuAt) return;
    liveGpuAtRef.current = Date.now();
    setHistories((prev) => ({
      ...prev,
      gpu: appendGpuHistories(prev.gpu, liveGpu.gpus, HISTORY_LEN),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one history point per GPU sample
  }, [liveGpuAt]);

  const renderCard = React.useCallback(
    (id: string) => {
      const def = getCardDefinition(id, pluginManagerDefs);
      if (!def) return null;
      return (
        <CardSettingsContext.Provider
          value={
            effectiveLayout.slots.find((slot) => slot.id === id)?.settings ?? {}
          }
        >
          {def.render({ metrics: liveMetrics, histories, hostId })}
        </CardSettingsContext.Provider>
      );
    },
    [liveMetrics, histories, hostId, pluginManagerDefs, effectiveLayout.slots],
  );

  // Alt-tabbing away must not drop the session: only treat the page as hidden
  // after it stays hidden for the user's grace period (backgroundGraceS).
  const graceMs = backgroundGraceMs(
    useSettings("user").values.backgroundGraceS,
  );
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onVis = () => {
      clearTimeout(timer);
      if (!document.hidden) return setIsPageVisible(true);
      timer = setTimeout(() => setIsPageVisible(false), graceMs);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [graceMs]);

  const isActuallyVisible = isVisible && isPageVisible;

  React.useEffect(() => {
    if (!viewerSessionId || !isActuallyVisible || !hostId) return;
    const interval = setInterval(() => {
      void (async () => {
        if (await metricsApi.heartbeat(viewerSessionId, needsRef.current))
          return;
        // The server drops viewers of a computer that slept.
        const again = await metricsApi.registerViewer(hostId, needsRef.current);
        if (again.viewerSessionId) setViewerSessionId(again.viewerSessionId);
      })().catch(() => {});
    }, HEARTBEAT_MS);
    return () => clearInterval(interval);
  }, [viewerSessionId, isActuallyVisible, hostId, metricsApi]);

  // A card was added: ask the host for it now, not at the next poll.
  const sentNeedsRef = React.useRef(needsKey);
  React.useEffect(() => {
    if (!viewerSessionId || !hostId || sentNeedsRef.current === needsKey)
      return;
    sentNeedsRef.current = needsKey;
    metricsApi.heartbeat(viewerSessionId, needsRef.current).catch(() => {});
    const timer = setTimeout(() => {
      metricsApi
        .getMetrics(hostId)
        .then((data) => {
          if (data) setMetrics(data);
        })
        .catch(() => {});
    }, NEW_CARD_READ_MS);
    return () => clearTimeout(timer);
  }, [viewerSessionId, hostId, needsKey, metricsApi]);

  React.useEffect(() => {
    if (hostConfig?.id !== currentHostConfig?.id) {
      setServerStatus("offline");
      setMetrics(null);
      setHistories(emptyHistories());
    }
    setCurrentHostConfig(hostConfig);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only another host resets the view
  }, [hostConfig?.id]);

  const logServerActivity = async () => {
    if (
      !currentHostConfig?.id ||
      activityLoggedRef.current ||
      activityLoggingRef.current
    ) {
      return;
    }
    activityLoggingRef.current = true;
    activityLoggedRef.current = true;
    try {
      const hostName =
        currentHostConfig.name ||
        `${currentHostConfig.username}@${currentHostConfig.ip}`;
      await logActivity("server_stats", currentHostConfig.id, hostName);
    } catch {
      activityLoggedRef.current = false;
    } finally {
      activityLoggingRef.current = false;
    }
  };

  const pushHistory = React.useCallback((data: ServerMetrics) => {
    // CPU, memory and disk follow the live readings, see pushLive.
    setHistories((prev) => ({
      ...prev,
      gpu:
        Date.now() - liveGpuAtRef.current < LIVE_GPU_FRESH_MS
          ? prev.gpu
          : appendGpuHistories(prev.gpu, data.gpu?.gpus, HISTORY_LEN),
    }));
  }, []);

  // Polls that land while the tab is hidden wait here until it shows again.
  const visibleRef = React.useRef(isVisible);
  const heldRef = React.useRef<ServerMetrics[]>([]);
  React.useEffect(() => {
    visibleRef.current = isVisible;
    if (!isVisible || heldRef.current.length === 0) return;
    const held = heldRef.current;
    heldRef.current = [];
    setMetrics(held[held.length - 1]);
    held.forEach((data) => pushHistory(data));
  }, [isVisible, pushHistory]);

  const handleTOTPSubmit = async (totpCode: string) => {
    if (!totpSessionId || !currentHostConfig) return;
    try {
      const result = await metricsApi.submitTotp(
        totpSessionId,
        totpCode,
        needsRef.current,
      );
      if (result.success) {
        setTotpRequired(false);
        setTotpSessionId(null);
        setTotpVerified(true);
        if (result.viewerSessionId) setViewerSessionId(result.viewerSessionId);
      } else {
        toast.error(t("hostMetrics.totpFailed"));
      }
    } catch {
      toast.error(t("hostMetrics.totpFailed"));
    }
  };

  const handlePassphraseSubmit = (passphrase: string) => {
    keyPasswordRef.current = passphrase;
    setPassphraseRequired(false);
    metricsRetryRef.current.reset();
    metricsRetryRef.current.retryNow();
  };

  const handlePassphraseCancel = () => {
    setPassphraseRequired(false);
    onClose?.();
  };

  const handleTOTPCancel = async () => {
    setTotpRequired(false);
    if (currentHostConfig?.id) {
      await metricsApi.stopMetrics(currentHostConfig.id).catch(() => {});
    }
    onClose?.();
  };

  // The shell keeps the host list current, including plugin settings.
  const latestHost = useHost(hostConfig?.id);
  React.useEffect(() => {
    if (latestHost) {
      setCurrentHostConfig({
        ...(latestHost as unknown as HostConfig),
        id: Number(latestHost.id),
      });
    }
  }, [latestHost]);

  // Core's status check, the same one behind the host list's dot.
  const hostStatus = useHostStatus(hostId ?? undefined);
  const polledStatus = hostStatus?.status;
  React.useEffect(() => {
    if (!statusCheckEnabled) {
      setServerStatus("offline");
      return;
    }
    if (polledStatus) {
      setServerStatus(polledStatus === "online" ? "online" : "offline");
    }
  }, [polledStatus, statusCheckEnabled]);

  const stopMetricsPollingRef = React.useRef<(() => void) | null>(null);
  // Counts up when the tab closes, the page hides or the host changes, so a
  // connect that ends later does not start polling again.
  const runRef = React.useRef(0);
  const endRun = () => {
    runRef.current++;
  };

  /** Resolves false when it stopped to ask the person for something. */
  const fetchMetrics = React.useCallback(async (): Promise<boolean> => {
    // The server decides if metrics can run: a shared host's own auth type
    // says nothing about the login this person's folder credentials give it.
    if (!currentHostConfig?.id) return false;
    const run = runRef.current;

    if (!totpVerified) {
      addLog({
        type: "info",
        stage: "stats_connecting",
        message: `Connecting to ${currentHostConfig.username}@${currentHostConfig.ip}:${currentHostConfig.port}`,
      });
      sentNeedsRef.current = needsRef.current.join(",");
      const result = await metricsApi.startMetrics(currentHostConfig.id, {
        keyPassword: keyPasswordRef.current,
        needs: needsRef.current,
      });
      if (run !== runRef.current) {
        void metricsApi
          .stopMetrics(currentHostConfig.id, result.viewerSessionId)
          .catch(() => {});
        return false;
      }
      result?.connectionLogs?.forEach((log) =>
        addLog(log as ConnectionLogPayload),
      );
      setLoginMissing(result.status === "password_required");
      if (result.status === "password_required") return false;
      if (result.status === "passphrase_required") {
        if (keyPasswordRef.current) {
          toast.error(t("hostMetrics.incorrectPassphrase"));
        }
        keyPasswordRef.current = undefined;
        setPassphraseRequired(true);
        return false;
      }
      if (result.requires_totp) {
        setTotpRequired(true);
        setTotpSessionId(result.sessionId || null);
        setTotpPrompt(result.prompt || "Verification code");
        // The TOTP dialog gates further progress; retry loop pauses via `enabled`.
        return false;
      }
      if (result.viewerSessionId) setViewerSessionId(result.viewerSessionId);
    }

    // The connect above only opens the SSH session; the first real sample is
    // collected asynchronously on the backend (status check, then metrics
    // exec), so it isn't ready the instant the connection succeeds. Give it
    // a few short retries before treating the initial fetch as a failure.
    let data = await metricsApi.getMetrics(currentHostConfig.id);
    for (let i = 0; !data && i < 5; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (run !== runRef.current) return false;
      data = await metricsApi.getMetrics(currentHostConfig.id);
    }
    if (run !== runRef.current) return false;
    if (!data) {
      throw new Error(t("hostMetrics.connectionFailed"));
    }

    setMetrics(data);
    pushHistory(data);
    setServerStatus("online");
    logServerActivity();
    addLog({
      type: "success",
      stage: "connected",
      message: t("terminal.connected"),
    });

    let signature = metricsChangeKey(data);
    const minIntervalMs = statsConfig.metricsInterval * 1000;
    stopMetricsPollingRef.current?.();
    stopMetricsPollingRef.current = runAdaptivePolling(
      async () => {
        const next = await metricsApi.getMetrics(currentHostConfig.id);
        if (!next) throw new Error(t("hostMetrics.connectionFailed"));
        const nextSignature = metricsChangeKey(next);
        const changed = nextSignature !== signature;
        signature = nextSignature;
        // A hidden tab keeps polling but does not redraw: every card render
        // shares a thread with the tab in front.
        if (visibleRef.current) {
          setMetrics(next);
          pushHistory(next);
        } else {
          heldRef.current = [...heldRef.current, next].slice(-HISTORY_LEN);
        }
        return changed;
      },
      {
        minIntervalMs,
        maxIntervalMs: Math.min(120_000, minIntervalMs * 6),
        stablePollsPerStep: 3,
      },
      { runImmediately: false },
    );
    return true;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- logServerActivity only reads the host, listed here
  }, [
    currentHostConfig,
    totpVerified,
    statsConfig.metricsInterval,
    addLog,
    t,
    pushHistory,
    metricsApi,
  ]);

  const metricsRetry = useConnectionRetry({
    connect: async () => {
      try {
        if (await fetchMetrics()) metricsRetry.markConnected();
      } catch (error: unknown) {
        const logError = error as ConnectionLogError;
        if (logError.connectionLogs) {
          logError.connectionLogs.forEach((log) => addLog(log));
        } else {
          addLog({
            type: "error",
            stage: "connection",
            message:
              error instanceof Error
                ? error.message
                : t("hostMetrics.connectionFailed"),
          });
        }
        metricsRetry.markFailed();
      } finally {
        setResuming(false);
      }
    },
    enabled:
      isPageVisible &&
      metricsEnabled &&
      !totpRequired &&
      !passphraseRequired &&
      !!currentHostConfig?.id,
    autoStart: false,
  });

  const metricsRetryRef = React.useRef(metricsRetry);
  metricsRetryRef.current = metricsRetry;
  const connectionStatus = resuming ? "connected" : metricsRetry.status;

  // Connects once per host and stays connected while this tab exists, even
  // when the user switches to another tab and back. Only the browser tab
  // going into the background (isPageVisible) pauses/resumes it, switching
  // between Termix tabs must not tear down and reconnect the session.
  React.useEffect(() => {
    if (!metricsEnabled || !currentHostConfig?.id) return;
    if (!isPageVisible) backgroundedRef.current = true;

    let cancelled = false;

    const stopMetrics = async () => {
      stopMetricsPollingRef.current?.();
      stopMetricsPollingRef.current = null;
      if (currentHostConfig?.id) {
        await metricsApi
          .stopMetrics(currentHostConfig.id, viewerSessionId || undefined)
          .catch(() => {});
      }
    };

    const debounce = setTimeout(() => {
      if (cancelled) return;
      if (isPageVisible) {
        setResuming(backgroundedRef.current && !!metricsRef.current);
        backgroundedRef.current = false;
        clearLogs();
        metricsRetryRef.current.reset();
        metricsRetryRef.current.retryNow();
      } else {
        stopMetrics();
      }
    }, 500);

    return () => {
      cancelled = true;
      endRun();
      clearTimeout(debounce);
      stopMetricsPollingRef.current?.();
      stopMetricsPollingRef.current = null;
      if (currentHostConfig?.id) {
        metricsApi.stopMetrics(currentHostConfig.id).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reconnects only for another host, page visibility or the toggle
  }, [currentHostConfig?.id, isPageVisible, metricsEnabled]);

  // After a successful TOTP submit, resume the connect flow immediately.
  React.useEffect(() => {
    if (totpVerified && !totpRequired) {
      metricsRetryRef.current.reset();
      metricsRetryRef.current.retryNow();
    }
  }, [totpVerified, totpRequired]);

  const wrapperStyle: React.CSSProperties = {
    opacity: isVisible ? 1 : 0,
    height: "100%",
    width: "100%",
  };

  const handleRefresh = async () => {
    if (!currentHostConfig?.id) return;
    if (connectionStatus !== "connected") {
      metricsRetry.retryNow();
      return;
    }
    try {
      setIsRefreshing(true);
      const data = await metricsApi.getMetrics(currentHostConfig.id);
      if (data) {
        setMetrics(data);
        pushHistory(data);
      }
    } catch {
      setServerStatus("offline");
    } finally {
      setIsRefreshing(false);
    }
  };

  const showCards =
    metricsEnabled && connectionStatus === "connected" && metrics;
  const showOffline =
    metricsEnabled &&
    connectionStatus !== "connecting" &&
    !metrics &&
    serverStatus === "offline";

  return (
    <div
      style={wrapperStyle}
      className="relative flex flex-col overflow-hidden"
      tabIndex={-1}
      onKeyDown={(event) =>
        handleLayoutHistoryKeyDown(event, {
          editMode,
          isVisible,
          canUndo,
          canRedo,
          undo,
          redo,
        })
      }
    >
      <HistoryRangeProvider hostId={hostId ?? null}>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {!totpRequired &&
              (connectionStatus === "connected" || showOffline) && (
                <ActionRow
                  end={
                    editMode ? (
                      <span className="hidden truncate text-small text-fg-dim lg:inline">
                        {t("hostMetrics.editModeInstructions")}
                      </span>
                    ) : (
                      <>
                        <ComponentSlot
                          slotId="host-metrics.toolbar"
                          props={{
                            hostId: currentHostConfig?.id,
                            host: currentHostConfig,
                          }}
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={handleRefresh}
                          busy={isRefreshing}
                          title={t("hostMetrics.refresh")}
                          aria-label={t("hostMetrics.refresh")}
                        >
                          <SyncIcon />
                        </Button>
                        <UpkeepMenu host={currentHostConfig} />
                      </>
                    )
                  }
                >
                  {editMode ? (
                    <>
                      <LayoutEditButtons
                        onDone={finishEditing}
                        canUndo={canUndo}
                        canRedo={canRedo}
                        onStep={(way) => (way === "undo" ? undo() : redo())}
                      />
                      <Button
                        variant="ghost"
                        onClick={() => setTemplatesOpen(true)}
                      >
                        {t("hostMetrics.layoutTemplates.open")}
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => setTransferOpen(true)}
                      >
                        {t("hostMetrics.transfer.open")}
                      </Button>
                      <Button variant="ghost" onClick={discardChanges}>
                        {t("hostMetrics.discardChanges")}
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() =>
                          setLayout(
                            defaultLayoutFromWidgets(
                              statsConfig.enabledWidgets ?? [],
                            ),
                          )
                        }
                      >
                        {t("tileGrid.reset")}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button onClick={beginEditing}>
                        {t("hostMetrics.customize")}
                      </Button>
                      {showCards && <HistoryRangeTabs />}
                    </>
                  )}
                </ActionRow>
              )}

            {showCards && (
              <HostMetricsGrid
                key={hostId}
                layout={gridLayout}
                editMode={editMode && isVisible}
                renderCard={renderCard}
                cardCatalog={cardCatalog}
                cardLabel={cardLabel}
                onChange={setLayout}
              />
            )}
          </div>

          {metricsEnabled && !totpRequired && (
            <ConnectionScreen
              status={showOffline ? "error" : connectionStatus}
              unavailable={noticeFor(
                loginMissing,
                t("hostMetrics.needsPassword"),
              )}
              host={currentHostConfig?.name || currentHostConfig?.ip}
              message={t("hostMetrics.connecting")}
              detail={
                currentHostConfig
                  ? connectionTarget(currentHostConfig)
                  : undefined
              }
              attempt={metricsRetry.attempt}
              maxAttempts={metricsRetry.maxAttempts}
              nextRetryInMs={metricsRetry.nextRetryInMs}
              onManualRetry={metricsRetry.retryNow}
              onEditHost={onEditHost}
              onOpenTerminal={onOpenTerminal}
              noAnswerAction={
                !!currentHostConfig?.id && (
                  <WakeButton hostId={currentHostConfig.id} />
                )
              }
              checkAction={<CheckButton host={currentHostConfig} />}
            />
          )}
        </div>
      </HistoryRangeProvider>

      {transferOpen && <DataTransfer onClose={() => setTransferOpen(false)} />}

      {templatesOpen && hostId != null && (
        <LayoutTemplates
          key={hostId}
          layout={effectiveLayout}
          cardLabel={cardLabel}
          onClose={() => setTemplatesOpen(false)}
          onApply={preferences.applyTemplate}
        />
      )}

      <PassphraseDialog
        isOpen={passphraseRequired}
        onSubmit={handlePassphraseSubmit}
        onCancel={handlePassphraseCancel}
        hostInfo={{
          ip: currentHostConfig?.ip ?? "",
          port: currentHostConfig?.port ?? 22,
          username: currentHostConfig?.username ?? "",
          name: currentHostConfig?.name,
        }}
        backgroundColor="var(--tmx-content)"
      />

      <TOTPDialog
        isOpen={totpRequired}
        prompt={totpPrompt}
        onSubmit={handleTOTPSubmit}
        onCancel={handleTOTPCancel}
        backgroundColor="var(--tmx-content)"
      />
    </div>
  );
}

export function HostMetricsTab(props: HostMetricsProps): React.ReactElement {
  return (
    <ConnectionLogProvider>
      <HostMetricsInner {...props} />
    </ConnectionLogProvider>
  );
}
