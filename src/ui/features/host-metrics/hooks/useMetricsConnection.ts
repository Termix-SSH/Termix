import React from "react";
import { toast } from "sonner";
import { useTranslation, useConnectionRetry, logActivity } from "@/app-api";
import { useConnectionLog } from "@/components/connection/use-connection-log";
import { runAdaptivePolling } from "@/lib/adaptive-polling";
import type { ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { useHostMetricsApi } from "../host-metrics-api";
import { metricsChangeKey } from "../metrics-change-key";
import type { MetricsHostConfig } from "../host-config";

type ConnectionLogPayload = Parameters<
  ReturnType<typeof useConnectionLog>["addLog"]
>[0];
type ConnectionLogError = Error & {
  connectionLogs?: ConnectionLogPayload[];
};

interface ConnectionOptions {
  host: MetricsHostConfig | undefined;
  metricsEnabled: boolean;
  intervalSeconds: number;
  isPageVisible: boolean;
  hasMetrics: boolean;
  viewer: {
    viewerSessionId: string | null;
    setViewerSessionId: (id: string) => void;
    needsRef: React.RefObject<string[]>;
    markNeedsSent: () => void;
  };
  /** The first sample of a connection, and one read by hand. */
  show: (data: ServerMetrics) => void;
  /** A sample from the poll. */
  receive: (data: ServerMetrics) => void;
  setServerStatus: (status: "online" | "offline") => void;
  onClose?: () => void;
}

/** Logs that this person looked at the host's stats, once per tab. */
function useStatsActivity(host: MetricsHostConfig | undefined) {
  const loggedRef = React.useRef(false);
  return async () => {
    if (!host?.id || loggedRef.current) return;
    loggedRef.current = true;
    try {
      const hostName = host.name || `${host.username}@${host.ip}`;
      await logActivity("server_stats", host.id, hostName);
    } catch {
      loggedRef.current = false;
    }
  };
}

/**
 * Signs in, waits for the first sample, then polls. Stays connected while the
 * tab exists, and stops while the browser page is in the background.
 */
export function useMetricsConnection({
  host,
  metricsEnabled,
  intervalSeconds,
  isPageVisible,
  hasMetrics,
  viewer,
  show,
  receive,
  setServerStatus,
  onClose,
}: ConnectionOptions) {
  const { t } = useTranslation();
  const metricsApi = useHostMetricsApi();
  const { addLog, clearLogs } = useConnectionLog();
  const logServerActivity = useStatsActivity(host);
  const { viewerSessionId, setViewerSessionId, needsRef } = viewer;

  const [passphraseRequired, setPassphraseRequired] = React.useState(false);
  // No password saved, and this tab has nowhere to type one.
  const [loginMissing, setLoginMissing] = React.useState(false);
  const keyPasswordRef = React.useRef<string | undefined>(undefined);
  const [totp, setTotp] = React.useState<{
    sessionId: string | null;
    prompt: string;
  } | null>(null);
  const [totpVerified, setTotpVerified] = React.useState(false);
  const totpRequired = !!totp;
  // Reconnecting after the page was in the background: the last cards stay up.
  const [resuming, setResuming] = React.useState(false);
  const backgroundedRef = React.useRef(false);
  const hasMetricsRef = React.useRef(hasMetrics);
  hasMetricsRef.current = hasMetrics;

  const stopPollingRef = React.useRef<(() => void) | null>(null);
  // Counts up when the tab closes, the page hides or the host changes, so a
  // connect that ends later does not start polling again.
  const runRef = React.useRef(0);
  const endRun = () => {
    runRef.current++;
  };

  const stopPolling = () => {
    stopPollingRef.current?.();
    stopPollingRef.current = null;
  };

  /** Resolves false when it stopped to ask the person for something. */
  const signIn = async (current: MetricsHostConfig): Promise<boolean> => {
    const run = runRef.current;
    addLog({
      type: "info",
      stage: "stats_connecting",
      message: `Connecting to ${current.username}@${current.ip}:${current.port}`,
    });
    viewer.markNeedsSent();
    const result = await metricsApi.startMetrics(current.id, {
      keyPassword: keyPasswordRef.current,
      needs: needsRef.current,
    });
    if (run !== runRef.current) {
      void metricsApi
        .stopMetrics(current.id, result.viewerSessionId)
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
      // The TOTP dialog gates further progress; retry loop pauses via `enabled`.
      setTotp({
        sessionId: result.sessionId || null,
        prompt: result.prompt || "Verification code",
      });
      return false;
    }
    if (result.viewerSessionId) setViewerSessionId(result.viewerSessionId);
    return true;
  };

  /**
   * Signing in only opens the SSH session; the server collects the first sample
   * after it, so it gets a few short retries before this counts as a failure.
   * Null when the run ended while waiting.
   */
  const firstSample = async (id: number): Promise<ServerMetrics | null> => {
    const run = runRef.current;
    let data = await metricsApi.getMetrics(id);
    for (let i = 0; !data && i < 5; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (run !== runRef.current) return null;
      data = await metricsApi.getMetrics(id);
    }
    if (run !== runRef.current) return null;
    if (!data) throw new Error(t("hostMetrics.connectionFailed"));
    return data;
  };

  const startPolling = (id: number, first: ServerMetrics) => {
    let signature = metricsChangeKey(first);
    const minIntervalMs = intervalSeconds * 1000;
    stopPolling();
    stopPollingRef.current = runAdaptivePolling(
      async () => {
        const next = await metricsApi.getMetrics(id);
        if (!next) throw new Error(t("hostMetrics.connectionFailed"));
        const nextSignature = metricsChangeKey(next);
        const changed = nextSignature !== signature;
        signature = nextSignature;
        receive(next);
        return changed;
      },
      {
        minIntervalMs,
        maxIntervalMs: Math.min(120_000, minIntervalMs * 6),
        stablePollsPerStep: 3,
      },
      { runImmediately: false },
    );
  };

  /** Resolves false when it stopped before a first sample. */
  const connect = async (): Promise<boolean> => {
    // The server decides if metrics can run: a shared host's own auth type
    // says nothing about the login this person's folder credentials give it.
    if (!host?.id) return false;
    if (!totpVerified && !(await signIn(host))) return false;
    const data = await firstSample(host.id);
    if (!data) return false;
    show(data);
    setServerStatus("online");
    void logServerActivity();
    addLog({
      type: "success",
      stage: "connected",
      message: t("terminal.connected"),
    });
    startPolling(host.id, data);
    return true;
  };

  const retry = useConnectionRetry({
    connect: async () => {
      try {
        if (await connect()) retry.markConnected();
      } catch (error: unknown) {
        const logs = (error as ConnectionLogError).connectionLogs;
        if (logs) {
          logs.forEach((log) => addLog(log));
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
        retry.markFailed(error);
      } finally {
        setResuming(false);
      }
    },
    enabled:
      isPageVisible &&
      metricsEnabled &&
      !totpRequired &&
      !passphraseRequired &&
      !!host?.id,
    autoStart: false,
  });

  const retryRef = React.useRef(retry);
  retryRef.current = retry;
  const restart = () => {
    retryRef.current.reset();
    retryRef.current.retryNow();
  };

  // Connects once per host and stays connected while this tab exists, even
  // when the user switches to another tab and back. Only the browser tab
  // going into the background (isPageVisible) pauses/resumes it, switching
  // between Termix tabs must not tear down and reconnect the session.
  React.useEffect(() => {
    if (!metricsEnabled || !host?.id) return;
    const id = host.id;
    if (!isPageVisible) backgroundedRef.current = true;

    let cancelled = false;

    const debounce = setTimeout(() => {
      if (cancelled) return;
      if (isPageVisible) {
        setResuming(backgroundedRef.current && hasMetricsRef.current);
        backgroundedRef.current = false;
        clearLogs();
        restart();
      } else {
        stopPolling();
        void metricsApi
          .stopMetrics(id, viewerSessionId || undefined)
          .catch(() => {});
      }
    }, 500);

    return () => {
      cancelled = true;
      endRun();
      clearTimeout(debounce);
      stopPolling();
      metricsApi.stopMetrics(id).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reconnects only for another host, page visibility or the toggle
  }, [host?.id, isPageVisible, metricsEnabled]);

  // After a successful TOTP submit, resume the connect flow immediately.
  React.useEffect(() => {
    if (totpVerified && !totpRequired) restart();
  }, [totpVerified, totpRequired]);

  const submitTotp = async (code: string) => {
    if (!totp?.sessionId || !host) return;
    try {
      const result = await metricsApi.submitTotp(
        totp.sessionId,
        code,
        needsRef.current,
      );
      if (!result.success) {
        toast.error(t("hostMetrics.totpFailed"));
        return;
      }
      setTotp(null);
      setTotpVerified(true);
      if (result.viewerSessionId) setViewerSessionId(result.viewerSessionId);
    } catch {
      toast.error(t("hostMetrics.totpFailed"));
    }
  };

  const cancelTotp = async () => {
    setTotp(null);
    if (host?.id) await metricsApi.stopMetrics(host.id).catch(() => {});
    onClose?.();
  };

  const submitPassphrase = (passphrase: string) => {
    keyPasswordRef.current = passphrase;
    setPassphraseRequired(false);
    restart();
  };

  const cancelPassphrase = () => {
    setPassphraseRequired(false);
    onClose?.();
  };

  const status = resuming ? ("connected" as const) : retry.status;

  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const refresh = async () => {
    if (!host?.id) return;
    if (status !== "connected") {
      retry.retryNow();
      return;
    }
    try {
      setIsRefreshing(true);
      const data = await metricsApi.getMetrics(host.id);
      if (data) show(data);
    } catch {
      setServerStatus("offline");
    } finally {
      setIsRefreshing(false);
    }
  };

  return {
    status,
    refresh,
    isRefreshing,
    retry,
    loginMissing,
    passphrase: {
      required: passphraseRequired,
      submit: submitPassphrase,
      cancel: cancelPassphrase,
    },
    totp: {
      required: totpRequired,
      prompt: totp?.prompt ?? "",
      submit: submitTotp,
      cancel: cancelTotp,
    },
  };
}
