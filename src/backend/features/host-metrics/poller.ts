import type { PluginHostStatusEntry } from "../../plugins/sdk/backend.js";
import { readHostMetricsSettings } from "../../../types/host-metrics/stats-widgets.js";
import {
  collectMetrics,
  isHostKeyVerificationError,
  type CollectDeps,
} from "./collect.js";
import { type CollectedMetrics } from "./widgets/index.js";
import { hostKeyRefusalReason } from "../shared/host-key-refusal.js";
import type { UpdateStatus } from "../../../types/host-metrics/metrics.js";
import { supportsMetrics, type MetricsHost } from "./helpers.js";
import { type FeatureLogger } from "../shared/logger.js";
import type { HostMetricsRepository } from "./repository.js";
import { sessionKey, type MetricsViewer } from "./sessions.js";
import {
  canStartInitialMetrics,
  metricsConcurrencyFor,
  type MetricsState,
} from "./state.js";
import { coversNeeds, type MetricsNeeds } from "./widgets/facts.js";
import type { SavedUpdates } from "./widgets/updates.js";
import { runWithoutActor } from "../../plugins/actor.js";
import { pluginEvents } from "../../plugins/events.js";
import type { FeatureContext } from "../types.js";
import { getErrorMessage } from "../../utils/error-message.js";

const DEFAULT_METRICS_INTERVAL = 30;
const DEFAULT_RETENTION_DAYS = 7;
/** Viewers that stop sending heartbeats are dropped after this long. */
const VIEWER_TIMEOUT_MS = 120_000;
/** The slow update check comes this long after the first quick sample. */
const UPDATE_CHECK_DELAY_MS = 3000;
/** A host that hangs lets the next one start after this long. */
export const POLL_TURN_MS = 10_000;

export const TOPIC_SNAPSHOT = "plugin.host-metrics.snapshot";
export const TOPIC_STATUS = "plugin.host-metrics.status";
export const TOPIC_HEALTH_CHECK = "plugin.host-metrics.health-check";

/** Where collection stands for a host, sent when it changes. */
type CollectionState =
  "collecting" | "auth_failed" | "host_key_changed" | "unreachable";

interface SnapshotPayload {
  hostId: number;
  ownerUserId: string;
  metrics: CollectedMetrics;
}

interface CollectionStatusPayload {
  hostId: number;
  ownerUserId: string;
  state: CollectionState;
  previous: CollectionState | null;
}

interface Polled {
  host: MetricsHost;
  viewerUserId: string;
  stop: () => void;
}

interface PollerDeps extends CollectDeps {
  ctx: FeatureContext;
  log: FeatureLogger;
  repository: HostMetricsRepository;
  updates: SavedUpdates;
  /** Repeating timer; tests swap it. */
  every?: typeof everyWithJitter;
}

/**
 * Heavy SSH metrics for hosts somebody is looking at. Polling starts with the
 * first viewer and stops with the last one; a viewer is a tab, a dashboard
 * card, or another plugin through the "host-metrics.viewers" service.
 */
export class MetricsPoller {
  private readonly starts = new Map<number, symbol>();
  private readonly polled = new Map<number, Polled>();
  private readonly metrics = new Map<
    number,
    { data: CollectedMetrics; timestamp: number }
  >();
  private readonly viewers = new Map<number, Set<string>>();
  private readonly viewerDetails = new Map<string, MetricsViewer>();
  private readonly inFlight = new Set<number>();
  private readonly initialRequested = new Set<number>();
  /** What the last poll of each host was asked for. */
  private readonly sampledFor = new Map<number, MetricsNeeds>();
  private readonly collectionState = new Map<number, CollectionState>();

  constructor(private readonly deps: PollerDeps) {}

  private get ctx() {
    return this.deps.ctx;
  }

  private get state(): MetricsState {
    return this.deps.state;
  }

  getMetrics(hostId: number) {
    return this.metrics.get(hostId);
  }

  /** Every host with a sample in memory. Starts nothing. */
  latestSamples(): Array<{
    hostId: number;
    data: CollectedMetrics;
    timestamp: number;
  }> {
    return [...this.metrics.entries()].map(([hostId, sample]) => ({
      hostId,
      ...sample,
    }));
  }

  isPolling(hostId: number): boolean {
    return this.polled.has(hostId);
  }

  hasViewers(hostId: number): boolean {
    return (this.viewers.get(hostId)?.size ?? 0) > 0;
  }

  /** What a poll of this host has to read: what any viewer shows. */
  needsFor(hostId: number): MetricsNeeds {
    // Another plugin may use any part of a sample.
    if (pluginEvents.listenerCount(TOPIC_SNAPSHOT) > 0) return null;
    const needs = new Set<string>();
    for (const sessionId of this.viewers.get(hostId) ?? []) {
      const wanted = this.viewerDetails.get(sessionId)?.needs ?? null;
      if (wanted === null) return null;
      for (const id of wanted) needs.add(id);
    }
    return needs;
  }

  /** Without `needs` the viewer gets everything, like older apps expect. */
  registerViewer(
    hostId: number,
    sessionId: string,
    userId: string,
    needs: MetricsNeeds = null,
  ): void {
    let set = this.viewers.get(hostId);
    if (!set) {
      set = new Set();
      this.viewers.set(hostId, set);
    }
    set.add(sessionId);
    this.viewerDetails.set(sessionId, {
      sessionId,
      userId,
      hostId,
      needs,
      lastHeartbeat: Date.now(),
    });
    this.state.facts.reopened(hostId, needs);

    if (!this.starts.has(hostId)) {
      this.clearSnapshot(hostId);
      // Never let a failed start reach the request that registered it.
      void this.start(hostId, userId).catch((error) => {
        this.deps.log.warn("Could not start metrics polling", {
          operation: "start_metrics_unhandled",
          hostId,
          error: getErrorMessage(error),
        });
      });
    } else this.pollForNeeds(hostId);
  }

  /** Polls right away when a viewer shows more than the last sample has. */
  private pollForNeeds(hostId: number): void {
    const polled = this.polled.get(hostId);
    const had = this.sampledFor.get(hostId);
    if (!polled || had === undefined) return;
    if (!coversNeeds(had, this.needsFor(hostId)))
      runWithoutActor(() => this.schedulePoll(polled.host));
  }

  /** False when the viewer is gone, so the caller registers again. */
  updateHeartbeat(
    sessionId: string,
    userId?: string,
    needs?: MetricsNeeds,
  ): boolean {
    const viewer = this.viewerDetails.get(sessionId);
    if (!viewer || (userId && viewer.userId !== userId)) return false;
    viewer.lastHeartbeat = Date.now();
    if (needs !== undefined) {
      viewer.needs = needs;
      this.pollForNeeds(viewer.hostId);
    }
    return true;
  }

  unregisterViewer(hostId: number, sessionId: string, userId?: string): void {
    const viewer = this.viewerDetails.get(sessionId);
    if (viewer && userId && viewer.userId !== userId) return;
    const set = this.viewers.get(hostId);
    if (set) {
      set.delete(sessionId);
      if (set.size === 0) {
        this.viewers.delete(hostId);
        this.stop(hostId, false);
      }
    }
    this.viewerDetails.delete(sessionId);
  }

  /** Stops a host's polling without dropping its viewers. */
  pause(hostId: number): void {
    this.stop(hostId, false);
  }

  cleanupInactiveViewers(now = Date.now()): void {
    for (const [sessionId, viewer] of [...this.viewerDetails.entries()]) {
      if (now - viewer.lastHeartbeat > VIEWER_TIMEOUT_MS) {
        this.unregisterViewer(viewer.hostId, sessionId);
      }
    }
  }

  /** A host's details changed: drop what was cached and start over. */
  async hostUpdated(hostId: number): Promise<void> {
    this.state.hostCache.invalidate(hostId);
    // A new login deserves a new try.
    this.state.authFailures.reset(hostId);
    // It can be another machine now.
    this.state.facts.delete(hostId);
    await this.deps.updates.delete(hostId);
    this.ctx.ssh.dropPooled("stats", hostId);
    const polled = this.polled.get(hostId);
    if (polled) await this.start(hostId, polled.viewerUserId);
  }

  hostDeleted(hostId: number): void {
    this.stop(hostId, true);
    for (const sessionId of this.viewers.get(hostId) ?? []) {
      this.viewerDetails.delete(sessionId);
    }
    this.viewers.delete(hostId);
    this.collectionState.delete(hostId);
    this.state.authFailures.reset(hostId);
    this.state.backoff.reset(hostId);
    this.state.facts.delete(hostId);
    this.state.requestQueue.forget(hostId);
    this.deps.repository.forgetHost(hostId);
    void this.deps.updates.delete(hostId);
  }

  /** Core's status check says the host answers again. */
  hostStatusChanged(hostId: number, status: string): void {
    if (status === "offline") {
      this.clearSnapshot(hostId);
      return;
    }
    const polled = this.polled.get(hostId);
    if (polled) this.scheduleInitialPoll(polled.host);
  }

  hostKeyAccepted(hostId: number): void {
    this.state.authFailures.resetHostKeyFailure(hostId);
    // An open tab waits for this sample; the next timed poll can be far off.
    const polled = this.polled.get(hostId);
    if (polled) this.schedulePoll(polled.host);
  }

  /** Re-times every running host, after the admin interval changed. */
  async retimeAll(): Promise<void> {
    for (const [hostId, polled] of [...this.polled.entries()]) {
      await this.start(hostId, polled.viewerUserId);
    }
  }

  dispose(): void {
    for (const hostId of [...this.starts.keys()]) this.stop(hostId, true);
    this.viewers.clear();
    this.viewerDetails.clear();
    this.state.rateSamples.clear();
    this.state.facts.clear();
  }

  /** The host as `userId` may reach it, cached for a few minutes. */
  async resolve(hostId: number, userId: string): Promise<MetricsHost | null> {
    const cached = this.state.hostCache.get(
      hostId,
      userId,
    ) as MetricsHost | null;
    if (cached) return cached;
    const host = (await this.ctx.asUser(userId, () =>
      this.ctx.ssh.resolveHost(hostId),
    )) as MetricsHost | null;
    if (!host) return null;
    this.state.hostCache.set(hostId, userId, host);
    return host;
  }

  async settingsFor(hostId: number) {
    const settings = readHostMetricsSettings(
      await this.ctx.settings.getAll("host", hostId),
    );
    const adminInterval = Number(
      await this.ctx.settings.get<number>("metricsInterval"),
    );
    return {
      ...settings,
      intervalSeconds:
        settings.metricsInterval ??
        (Number.isInteger(adminInterval) && adminInterval >= 5
          ? adminInterval
          : DEFAULT_METRICS_INTERVAL),
    };
  }

  // A poll outlives the request that started it, so it never runs as that
  // request's actor. Whatever needs a user names one with asUser.
  private start(hostId: number, userId: string): Promise<void> {
    this.stop(hostId, false);
    const start = Symbol();
    this.starts.set(hostId, start);
    return runWithoutActor(() => this.startNow(hostId, userId, start)).finally(
      () => {
        if (this.starts.get(hostId) === start && !this.polled.has(hostId)) {
          this.starts.delete(hostId);
        }
      },
    );
  }

  private async startNow(
    hostId: number,
    userId: string,
    start: symbol,
  ): Promise<void> {
    const host = await this.resolve(hostId, userId);
    if (!host || this.starts.get(hostId) !== start) return;
    const hasSession = () =>
      !!this.deps.sessions.get(sessionKey(hostId, userId))?.isConnected;
    if (!(await supportsMetrics(host, this.ctx.ssh, hasSession))) return;

    const settings = await this.settingsFor(hostId);
    if (this.starts.get(hostId) !== start) return;
    if (!settings.metricsEnabled) {
      this.metrics.delete(hostId);
      return;
    }

    const intervalMs = settings.intervalSeconds * 1000;
    // One timer per host. Spread so a fleet does not fire on the same second.
    const stop = (this.deps.every ?? everyWithJitter)(
      intervalMs,
      Math.min(intervalMs * 0.2, 15_000),
      () => {
        const latest = this.polled.get(hostId);
        if (latest) this.schedulePoll(latest.host);
      },
    );
    this.polled.set(hostId, { host, viewerUserId: userId, stop });
    this.syncConcurrency();
    this.scheduleInitialPoll(host);
  }

  private stop(hostId: number, clearData: boolean): void {
    this.starts.delete(hostId);
    const polled = this.polled.get(hostId);
    if (polled) {
      polled.stop();
      this.polled.delete(hostId);
      this.syncConcurrency();
    }
    this.inFlight.delete(hostId);
    this.sampledFor.delete(hostId);
    if (clearData) {
      this.metrics.delete(hostId);
      this.state.hostCache.invalidate(hostId);
      this.state.rateSamples.clear(hostId);
    }
  }

  /** Keeps poll concurrency matched to how many hosts are being polled. */
  private syncConcurrency(): void {
    const target = metricsConcurrencyFor(this.polled.size);
    const limiter = this.state.metricsLimiter;
    if (target === limiter.limit) return;
    const previous = limiter.limit;
    limiter.setLimit(target);
    this.deps.log.info(
      `Metrics poll concurrency ${previous} -> ${target} for ${this.polled.size} host(s)`,
      { operation: "metrics_concurrency_resize" },
    );
  }

  /**
   * The first heavy sample waits for core's cheap status check to say the
   * host answers, so a whole fleet registering at once does not open a
   * burst of SSH connections to hosts that are down.
   */
  private scheduleInitialPoll(host: MetricsHost): void {
    if (this.metrics.has(host.id) || this.initialRequested.has(host.id)) {
      return;
    }
    this.initialRequested.add(host.id);
    void this.state.initialLimiter
      .run(async () => {
        // Background work has no request's actor; the owner may check.
        const status = await this.ctx.asUser(host.userId, async () => {
          const known: PluginHostStatusEntry | null =
            await this.ctx.hosts.status.get(host.id);
          return known ?? (await this.ctx.hosts.status.check(host.id));
        });
        if (!canStartInitialMetrics(status?.status, this.hasViewers(host.id))) {
          return;
        }
        await this.pollInTurn(host);
      })
      .catch((error) => {
        this.deps.log.error("Initial metrics polling failed", error, {
          operation: "initial_metrics_poll_unhandled",
          hostId: host.id,
        });
      })
      .finally(() => this.initialRequested.delete(host.id));
  }

  private schedulePoll(host: MetricsHost): void {
    void this.pollInTurn(host);
  }

  /**
   * Polls a host once a place is free. Resolves when the poll gives that
   * place back, which for a hanging host is before it ends.
   */
  private async pollInTurn(host: MetricsHost): Promise<void> {
    if (this.inFlight.has(host.id)) return;
    this.inFlight.add(host.id);
    await this.state.metricsLimiter.run(() => {
      const polling = this.poll(host)
        .catch((error) => {
          this.deps.log.error("Metrics polling failed", error, {
            operation: "metrics_poll_unhandled",
            hostId: host.id,
          });
        })
        .finally(() => {
          this.inFlight.delete(host.id);
          this.pollForNeeds(host.id);
        });
      return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, POLL_TURN_MS);
        void polling.then(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    });
  }

  private clearSnapshot(hostId: number): void {
    this.metrics.delete(hostId);
    this.state.rateSamples.clear(hostId);
    this.state.backoff.reset(hostId);
  }

  sessionConnected(hostId: number): void {
    this.clearSnapshot(hostId);
    const polled = this.polled.get(hostId);
    this.deps.state.authFailures.reset(hostId);
    if (polled) runWithoutActor(() => this.scheduleInitialPoll(polled.host));
  }

  /** One sample for one host. Public for tests. */
  async poll(host: MetricsHost): Promise<void> {
    const { state, log } = this.deps;
    if (!this.polled.has(host.id)) return;
    const needs = this.needsFor(host.id);
    // Set first, so a poll that is skipped or fails is not repeated right away.
    this.sampledFor.set(host.id, needs);
    if (state.authFailures.shouldSkip(host.id)) return;
    if (state.backoff.shouldSkip(host.id)) return;

    const settings = await this.settingsFor(host.id);
    if (!settings.metricsEnabled) return;

    await this.loadUpdates(host.id);

    try {
      const metrics = await collectMetrics(this.deps, host, settings, needs);
      // The host was deleted, or nobody watches it any more.
      if (!this.polled.has(host.id)) return;
      this.metrics.set(host.id, { data: metrics, timestamp: Date.now() });
      this.ctx.hosts.status.reportLogin(host.id, { ok: true });
      this.setCollectionState(host, "collecting");
      await this.recordSample(host.id, metrics);
      this.ctx.events.emit(TOPIC_SNAPSHOT, {
        hostId: host.id,
        ownerUserId: host.userId,
        metrics,
      } satisfies SnapshotPayload);
      state.backoff.reset(host.id);
      state.authFailures.reset(host.id);
      await this.keepUpdates(host.id, metrics.updates);
      if (state.facts.updatesWaiting(host.id, needs)) {
        this.ctx.schedule.after(UPDATE_CHECK_DELAY_MS, () => {
          if (this.polled.has(host.id)) this.schedulePoll(host);
        });
      }
    } catch (error) {
      const hostKeyChanged = isHostKeyVerificationError(error);
      const message = error instanceof Error ? error.message : "";
      const isAuthError = /authentication|permission denied/i.test(message);
      this.setCollectionState(
        host,
        hostKeyChanged
          ? "host_key_changed"
          : isAuthError
            ? "auth_failed"
            : "unreachable",
      );

      if (isAuthError) {
        // collectMetrics already recorded it; log the first occurrence only.
        if (!state.authFailures.shouldSkip(host.id)) {
          log.error("Stats collector connection failed", error, {
            operation: "stats_connect_failed",
            hostId: host.id,
          });
        }
        return;
      }

      if (hostKeyChanged) {
        state.authFailures.recordFailure(host.id, "HOST_KEY", true);
        const meta = {
          operation: "stats_host_key_verification_failed",
          hostId: host.id,
        };
        // A key nobody has trusted yet is expected on a new host.
        if (hostKeyRefusalReason(message) === "unverified")
          log.warn(
            "Stats collector waits for the host key to be trusted",
            meta,
          );
        else
          log.error(
            "Stats collector host key verification failed",
            error,
            meta,
          );
        return;
      }

      state.backoff.recordFailure(host.id);
      // Only log when a new retry window opens, not on every skipped poll.
      const backoff = state.backoff.getBackoffInfo(host.id);
      if (backoff !== null && !backoff.includes("polling suspended")) {
        log.error("Stats collector connection failed", error, {
          operation: "stats_connect_failed",
          hostId: host.id,
        });
      }
    }
  }

  /** Reads the update state now, after updates or a restart. */
  async refreshUpdates(host: MetricsHost): Promise<UpdateStatus | null> {
    const settings = await this.settingsFor(host.id);
    if (!settings.metricsEnabled) return null;
    const read = () =>
      collectMetrics(this.deps, host, settings, new Set(["updates"]));
    this.state.facts.restarted(host.id);
    // The first sample of a host leaves the update check out.
    const updates = (await read()).updates ?? (await read()).updates;
    await this.keepUpdates(host.id, updates);
    return updates ?? null;
  }

  /** Uses the saved update check until it is too old. */
  private async loadUpdates(hostId: number): Promise<void> {
    const facts = this.state.facts.get(hostId);
    if (facts.values.updates) return;
    const saved = (await this.deps.updates.all()).get(hostId);
    if (!saved) return;
    facts.values.updates = saved;
    facts.at.updates = Date.parse(saved.checkedAt) || 0;
  }

  private async keepUpdates(
    hostId: number,
    status: UpdateStatus | undefined,
  ): Promise<void> {
    const updates = this.deps.updates;
    if (status && (await updates.all()).get(hostId) !== status)
      await updates.set(hostId, status);
  }

  private setCollectionState(host: MetricsHost, next: CollectionState): void {
    const previous = this.collectionState.get(host.id) ?? null;
    if (previous === next) return;
    this.collectionState.set(host.id, next);
    this.ctx.events.emit(TOPIC_STATUS, {
      hostId: host.id,
      ownerUserId: host.userId,
      state: next,
      previous,
    } satisfies CollectionStatusPayload);
  }

  private async recordSample(
    hostId: number,
    metrics: CollectedMetrics,
  ): Promise<void> {
    try {
      const iface = metrics.network?.interfaces?.[0];
      const bytes = (value: string | null | undefined) => {
        const parsed = value ? parseInt(value, 10) : NaN;
        return Number.isNaN(parsed) ? null : parsed;
      };
      const retention = Number(
        await this.ctx.settings.get<number>("historyRetentionDays"),
      );
      await this.deps.repository.recordSample(
        {
          hostId,
          cpuPercent: metrics.cpu?.percent ?? null,
          memPercent: metrics.memory?.percent ?? null,
          swapPercent: metrics.swap?.percent ?? null,
          diskPercent: metrics.disk?.percent ?? null,
          netRxBytes: bytes(iface?.rxBytes),
          netTxBytes: bytes(iface?.txBytes),
        },
        Number.isInteger(retention) && retention >= 1
          ? Math.min(retention, 90)
          : DEFAULT_RETENTION_DAYS,
      );
    } catch (error) {
      this.deps.log.warn("Failed to write metrics history", {
        operation: "insert_metrics_history",
        hostId,
        error: getErrorMessage(error),
      });
    }
  }
}

/** Runs fn every ms, first after a random part of jitterMs. */
function everyWithJitter(
  ms: number,
  jitterMs: number,
  fn: () => void,
): () => void {
  let interval: NodeJS.Timeout | null = null;
  const start = setTimeout(
    () => {
      interval = setInterval(fn, ms);
      interval.unref?.();
    },
    ms + Math.floor(Math.random() * Math.max(0, jitterMs)),
  );
  start.unref?.();
  return () => {
    clearTimeout(start);
    if (interval) clearInterval(interval);
  };
}
