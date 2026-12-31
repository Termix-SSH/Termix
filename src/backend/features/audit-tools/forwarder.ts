/**
 * Sends each audit entry to the collector, in order and once.
 *
 * The stored log is the queue: a new entry only wakes the sender, which reads
 * everything after the last id the collector has. That covers entries written
 * while the collector or Termix was down with the same code.
 */

import type { FeatureContext } from "../types.js";
import {
  createCurrentAuditLogRepository,
  createCurrentLazyPluginStorageRepository,
} from "../../database/repositories/factory.js";
import { formatSqlTimestamp } from "../../database/repositories/sql-timestamp.js";
import { auditEntry } from "../../audit/audit-entry.js";
import { onAuditEntry } from "../../audit/audit-hooks.js";
import {
  describeFailure,
  deliver,
  type Collector,
  type DeliveryFailure,
} from "./collector.js";
import { getErrorMessage } from "../../utils/error-message.js";

export const STATE_KEY = "forwardState";
/** The plugin's position: the time of the last entry the collector had. */
export const OLD_POSITION_KEY = "forwardedUntil";
const BATCH = 100;
/** Entries sent per run. The next run carries on after a short pause. */
export const MAX_PER_RUN = 5000;
const PAUSE_MS = 1000;
/** Tests of the waiting itself make these shorter. */
export const timing = {
  /** A save changes several settings one by one, so wait for all of them. */
  settleMs: 1000,
  firstRetryMs: 5000,
};
const MAX_RETRY_MS = 5 * 60 * 1000;
/** After an error of our own, like settings that can't be read. */
const BROKEN_RETRY_MS = 60 * 1000;
/** One lost request is retried before anyone is told. */
const ALERT_AFTER = 2;
/** How long a stop waits for a request that is on its way. */
const STOP_WAIT_MS = 1500;

interface Failure extends DeliveryFailure {
  since: string;
  attempts: number;
  alerted: boolean;
}

interface ForwardState {
  /** The last entry the collector has. */
  id: number;
  sentAt: string | null;
  failure: Failure | null;
  /** Entries were dropped before the collector had them, not told yet. */
  lostSome?: boolean;
}

export interface ForwardStatus {
  state: "off" | "ok" | "failing";
  source: Collector["source"] | null;
  sentAt: string | null;
  failure: (DeliveryFailure & { since: string }) | null;
}

export function retryDelay(attempts: number): number {
  return Math.min(
    MAX_RETRY_MS,
    timing.firstRetryMs * 2 ** Math.max(0, attempts - 1),
  );
}

export function createForwarder(
  ctx: Pick<FeatureContext, "id" | "log" | "settings" | "notify">,
  readCollector: () => Promise<Collector | null>,
) {
  let running: Promise<void> | null = null;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  /** Goes up on a settings change, so a run with the old address ends. */
  let generation = 0;
  /** The waits between retries start over after a restart or a new setting. */
  let fresh = true;
  let loggedFailure = false;
  let creating: Promise<ForwardState> | null = null;
  const abort = new AbortController();

  const kv = createCurrentLazyPluginStorageRepository;
  const auditLog = createCurrentAuditLogRepository;

  async function readState(): Promise<ForwardState | null> {
    const raw = await kv().get(ctx.id, STATE_KEY);
    try {
      const state = JSON.parse(raw ?? "null") as ForwardState | null;
      return state && Number.isInteger(state.id) ? state : null;
    } catch {
      return null;
    }
  }

  const writeState = (state: ForwardState) =>
    kv().set(ctx.id, STATE_KEY, JSON.stringify(state));

  /** Where the plugin stopped, or the end of the log on the first use. */
  async function firstState(): Promise<ForwardState> {
    const existing = await readState();
    if (existing) return existing;
    let until: number = NaN;
    const old = await kv().get(ctx.id, OLD_POSITION_KEY);
    try {
      until = Date.parse(String(JSON.parse(old ?? "null")));
    } catch {
      // Not a time: start from the end.
    }
    const known = !Number.isNaN(until);
    const state: ForwardState = {
      id: await auditLog().lastId(
        known ? formatSqlTimestamp(new Date(until)) : undefined,
      ),
      sentAt: known ? new Date(until).toISOString() : null,
      failure: null,
    };
    await writeState(state);
    if (old !== null) await kv().delete(ctx.id, OLD_POSITION_KEY);
    return state;
  }

  function ensureState(): Promise<ForwardState> {
    creating ??= firstState().finally(() => {
      creating = null;
    });
    return creating;
  }

  /** Never throws: the entries matter more than the alert. */
  async function alert(
    category: "forward-failed" | "forward-recovered",
    title: string,
    body: string,
    severity: "warning" | "info",
  ): Promise<boolean> {
    try {
      if ((await ctx.settings.get<boolean>("alertOnFailure")) === false) {
        return false;
      }
      await ctx.notify.send({
        title,
        body,
        severity,
        category: `${ctx.id}.${category}`,
        audience: "admins",
      });
      return true;
    } catch (error) {
      ctx.log.warn(
        `Could not send an audit forwarding alert: ${getErrorMessage(error)}`,
      );
      return false;
    }
  }

  async function noteFailure(
    state: ForwardState,
    failure: DeliveryFailure,
  ): Promise<void> {
    const before = state.failure;
    const attempts = (before?.attempts ?? 0) + 1;
    const reason = describeFailure(failure);
    if (!loggedFailure) {
      loggedFailure = true;
      ctx.log.warn(
        `Audit forwarding failed: ${reason}. Entries wait in the audit log until it works again`,
      );
    }
    state.failure = {
      ...failure,
      since: before?.since ?? new Date().toISOString(),
      attempts,
      alerted: before?.alerted ?? false,
    };
    if (!state.failure.alerted && attempts >= ALERT_AFTER) {
      state.failure.alerted = await alert(
        "forward-failed",
        "Audit log forwarding failed",
        `New audit entries are not reaching the collector: ${reason}. They are sent when it works again, as long as the audit log keeps them.`,
        "warning",
      );
    }
  }

  /** Moves over entries the log dropped while they waited, and says so. */
  async function skipPruned(state: ForwardState): Promise<boolean> {
    const { anchor } = await auditLog().readChainPoints();
    if (!anchor || anchor.id <= state.id) return false;
    ctx.log.warn(
      `Audit entries ${state.id + 1} to ${anchor.id} never reached the collector: the audit log was full or past its retention and dropped them first`,
    );
    state.id = anchor.id;
    return true;
  }

  async function noteSuccess(
    state: ForwardState,
    lostSome: boolean,
  ): Promise<void> {
    const before = state.failure;
    state.failure = null;
    if (!before) return;
    if (loggedFailure) ctx.log.info("Audit forwarding works again");
    loggedFailure = false;
    if (before.alerted) {
      await alert(
        "forward-recovered",
        "Audit log forwarding recovered",
        lostSome
          ? "The collector accepts audit entries again. The ones it missed are being sent, but the oldest were already dropped from the audit log."
          : "The collector accepts audit entries again. The ones it missed are being sent.",
        "info",
      );
    }
  }

  async function run(): Promise<void> {
    const mine = generation;
    const collector = await readCollector();
    if (!collector) {
      // Turned off: a problem from before is over.
      const state = await readState();
      if (state?.failure) await writeState({ ...state, failure: null });
      loggedFailure = false;
      return;
    }

    const state = await ensureState();
    if (fresh && state.failure) state.failure.attempts = 0;
    fresh = false;
    let sent = 0;
    let dirty = await skipPruned(state);
    if (dirty) state.lostSome = true;
    try {
      for (;;) {
        const rows = await auditLog().listChainBatch(state.id, BATCH);
        if (rows.length === 0) return;
        for (const row of rows) {
          if (stopped || mine !== generation) return;
          const failure = await deliver(
            collector,
            auditEntry(row),
            abort.signal,
          );
          if (failure) {
            // Cut off by a shutdown, which says nothing about the collector.
            if (abort.signal.aborted) return;
            dirty = true;
            await noteFailure(state, failure);
            // New settings have their own run waiting already.
            if (mine === generation) {
              schedule(retryDelay(state.failure!.attempts));
            }
            return;
          }
          state.id = row.id;
          state.sentAt = new Date().toISOString();
          dirty = true;
          await noteSuccess(state, state.lostSome ?? false);
          delete state.lostSome;
          sent += 1;
        }
        await writeState(state);
        dirty = false;
        if (sent >= MAX_PER_RUN) {
          schedule(PAUSE_MS);
          return;
        }
      }
    } finally {
      if (dirty) await writeState(state);
    }
  }

  function schedule(delay: number): void {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      wake();
    }, delay);
    timer.unref?.();
  }

  /** Sends what is waiting, unless a retry is already planned. */
  function wake(): void {
    if (stopped || timer) return;
    if (running) {
      again = true;
      return;
    }
    running = run()
      .catch((error) => {
        ctx.log.error("Audit forwarding stopped early", error);
        schedule(BROKEN_RETRY_MS);
      })
      .finally(() => {
        running = null;
        if (again) {
          again = false;
          wake();
        }
      });
  }

  /** Something about the collector changed: try again soon, from new. */
  function restart(): void {
    generation += 1;
    fresh = true;
    schedule(timing.settleMs);
    // Forwarding that was just turned on starts here, not a second later.
    void readCollector()
      .then((collector) => (collector ? ensureState() : null))
      .catch(() => {});
  }

  return {
    /** Sends what was written while Termix was down. */
    start: wake,

    /** Listens for new entries. Returns the remover. */
    listen(): () => void {
      return onAuditEntry((entry) => {
        if (entry.id !== undefined) {
          wake();
          return;
        }
        // Could not be stored, so this is the only chance to pass it on.
        void readCollector()
          .then(
            (collector) =>
              collector &&
              deliver(
                collector,
                { ...entry, timestamp: entry.timestamp.toISOString() },
                abort.signal,
              ),
          )
          .catch(() => {});
      });
    },

    restart,

    async status(): Promise<ForwardStatus> {
      const collector = await readCollector();
      const state = await readState();
      const failure = collector ? state?.failure : null;
      return {
        state: !collector ? "off" : failure ? "failing" : "ok",
        source: collector?.source ?? null,
        sentAt: state?.sentAt ?? null,
        failure: failure
          ? {
              code: failure.code,
              since: failure.since,
              ...(failure.status ? { status: failure.status } : {}),
            }
          : null,
      };
    },

    /** Lets a request that is on its way finish, so it is not sent twice. */
    async stop(): Promise<void> {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      if (!running) return;
      const cut = setTimeout(() => abort.abort(), STOP_WAIT_MS);
      await running;
      clearTimeout(cut);
    },
  };
}

export type Forwarder = ReturnType<typeof createForwarder>;
