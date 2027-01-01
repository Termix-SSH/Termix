import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useSettings } from "@/app-api";
import type { ServerMetrics } from "../../../types/host-metrics/metrics.js";
import type { HostMetricsApi } from "./host-metrics-api";
import { liveIntervalMs, mergeLive, useLiveMetrics } from "./live-metrics";
import { metricsChangeKey } from "./metrics-change-key";
import {
  runAdaptivePolling,
  type AdaptivePollingPolicy,
} from "@/lib/adaptive-polling";

// Rows that stop changing slow down, but stay under the 120 second viewer timeout.
const REFRESH_POLICY: AdaptivePollingPolicy = {
  minIntervalMs: 30_000,
  maxIntervalMs: 60_000,
  stablePollsPerStep: 4,
  jitterRatio: 0.1,
  maxRequestDutyCycle: 0.25,
};
// Partial samples (an old agent, a router) still count as a change.
function changeKey(data: ServerMetrics | null): string | null {
  if (!data) return null;
  try {
    return metricsChangeKey(data);
  } catch {
    return JSON.stringify(data);
  }
}

// A page of many hosts keeps most of the browser's 6 connections free.
const REFRESH_CONCURRENCY = 3;
// A dashboard can list many hosts, so its rows follow the live sample more slowly than the tab does.
const SUMMARY_LIVE_MIN_MS = 10_000;
// Each live row holds an SSH connection, so the rest stay on the 30 second sample.
const SUMMARY_LIVE_MAX_HOSTS = 6;

interface Entry {
  refs: number;
  viewerSessionId?: string;
  data: ServerMetrics | null;
  listeners: Set<() => void>;
  /** What each watcher shows besides the basic numbers. */
  needs: Array<readonly string[]>;
}

/**
 * Latest metrics for hosts shown outside the tab (dashboard rows, homepage
 * widgets). Each watched host holds one viewer, so polling runs while
 * something shows it and stops with the last one.
 */
export function createMetricsSummaryStore(api: HostMetricsApi) {
  const entries = new Map<number, Entry>();
  let stopPolling: (() => void) | null = null;
  const liveHolders = new Set<object>();
  const liveWaiting: Array<{ holder: object; grant: () => void }> = [];

  function grantLive() {
    while (liveHolders.size < SUMMARY_LIVE_MAX_HOSTS && liveWaiting.length) {
      const next = liveWaiting.shift()!;
      liveHolders.add(next.holder);
      next.grant();
    }
  }

  const notify = (entry: Entry) => {
    for (const listener of entry.listeners) listener();
  };

  /** True when the host's sample moved enough to show. */
  async function refresh(hostId: number): Promise<boolean> {
    const entry = entries.get(hostId);
    if (!entry) return false;
    const before = changeKey(entry.data);
    const needs = [...new Set(entry.needs.flat())];
    try {
      if (
        entry.viewerSessionId &&
        !(await api.heartbeat(entry.viewerSessionId, needs))
      ) {
        entry.viewerSessionId = undefined;
      }
      if (!entry.viewerSessionId) {
        const registered = await api.registerViewer(hostId, needs);
        if (entries.get(hostId) !== entry) {
          if (registered.viewerSessionId)
            await api.unregisterViewer(hostId, registered.viewerSessionId);
          return false;
        }
        if (registered.viewerSessionId) {
          entry.viewerSessionId = registered.viewerSessionId;
        }
      }
      entry.data = await api.getMetrics(hostId);
    } catch {
      // Keep the last value; the next tick tries again.
    }
    if (entries.get(hostId) === entry) notify(entry);
    return changeKey(entry.data) !== before;
  }

  const waiting: (() => void)[] = [];
  let active = 0;
  async function schedule(hostId: number): Promise<boolean> {
    const entry = entries.get(hostId);
    if (active >= REFRESH_CONCURRENCY)
      await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      return entry && entries.get(hostId) === entry
        ? await refresh(hostId)
        : false;
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  }

  async function tick(): Promise<boolean> {
    const changes = await Promise.all([...entries.keys()].map(schedule));
    return changes.some(Boolean);
  }

  // One at a time: leaving a full dashboard must not hold up the next screen.
  let leaving: Promise<void> = Promise.resolve();
  function release(hostId: number, entry: Entry) {
    entries.delete(hostId);
    const { viewerSessionId } = entry;
    if (viewerSessionId) {
      leaving = leaving
        .then(() => api.unregisterViewer(hostId, viewerSessionId))
        .catch(() => {});
    }
    if (entries.size === 0 && stopPolling) {
      stopPolling();
      stopPolling = null;
    }
  }

  return {
    watch(
      hostId: number,
      listener: () => void,
      needs: readonly string[] = [],
    ): () => void {
      const entry: Entry = entries.get(hostId) ?? {
        refs: 0,
        data: null,
        listeners: new Set(),
        needs: [],
      };
      const known = entry.needs.flat();
      const read =
        !entries.has(hostId) || needs.some((n) => !known.includes(n));
      entries.set(hostId, entry);
      entry.refs++;
      entry.listeners.add(listener);
      entry.needs.push(needs);
      if (read) void schedule(hostId);
      stopPolling ??= runAdaptivePolling(tick, REFRESH_POLICY, {
        runImmediately: false,
      });
      return () => {
        entry.listeners.delete(listener);
        entry.needs.splice(entry.needs.indexOf(needs), 1);
        entry.refs--;
        if (entry.refs <= 0) release(hostId, entry);
      };
    },

    /** Asks for one of the few live slots. Calls grant when one is free. */
    claimLive(grant: () => void): () => void {
      const holder = {};
      liveWaiting.push({ holder, grant });
      grantLive();
      return () => {
        const waiting = liveWaiting.findIndex((w) => w.holder === holder);
        if (waiting >= 0) liveWaiting.splice(waiting, 1);
        if (liveHolders.delete(holder)) grantLive();
      };
    },

    get(hostId: number): ServerMetrics | null {
      return entries.get(hostId)?.data ?? null;
    },

    dispose() {
      for (const [hostId, entry] of [...entries.entries()]) {
        release(hostId, entry);
      }
    },
  };
}

export type MetricsSummaryStore = ReturnType<typeof createMetricsSummaryStore>;

/** The host's latest sample, polled while the calling component is shown. */
export function useMetricsSummary(
  store: MetricsSummaryStore,
  hostId: number | null | undefined,
  /** False when nothing shown needs live values (offline host, slow-only fields). */
  wantLive = true,
  /** Card ids shown besides the basic numbers, the same array every render. */
  needs?: readonly string[],
): ServerMetrics | null {
  // Stable per host, or every render would drop and re-add the viewer.
  const subscribe = useCallback(
    (onChange: () => void) =>
      hostId ? store.watch(hostId, onChange, needs) : () => {},
    [store, hostId, needs],
  );
  const slow = useSyncExternalStore(
    subscribe,
    () => (hostId ? store.get(hostId) : null),
    () => null,
  );
  const chosen = liveIntervalMs(useSettings("user").values.liveInterval);
  const wantsSlot = !!hostId && !!slow && wantLive && chosen != null;
  const [hasSlot, setHasSlot] = useState(false);
  useEffect(() => {
    if (!wantsSlot) return;
    const release = store.claimLive(() => setHasSlot(true));
    return () => {
      release();
      setHasSlot(false);
    };
  }, [store, wantsSlot]);
  const live = useLiveMetrics(
    hostId ?? null,
    wantsSlot && hasSlot,
    chosen == null ? null : Math.max(chosen, SUMMARY_LIVE_MIN_MS),
  );
  return mergeLive(slow, live);
}
