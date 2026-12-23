/**
 * Turns status checks into the few rows online history keeps: a change of
 * state, a pause, or the time Termix itself was off. A host that keeps going
 * up and down gets one "flapping" row an hour holding how much of it was
 * down, so it can't fill the table.
 */

import type { StoredState } from "../../../types/host-status/history.js";

/** Up and down changes in an hour before a host counts as flapping. */
export const FLAP_LIMIT = 10;
const FLAP_WINDOW_MS = 60 * 60_000;
/** A flapping host that stays put this long is steady again. */
const FLAP_CALM_MS = 15 * 60_000;
/** A shorter stop than this is a restart, not time worth leaving out. */
export const OFF_GAP_MS = 2 * 60_000;

export interface RecorderStore {
  latest(hostId: number): Promise<{ state: StoredState; at: number } | null>;
  /** The newest state of every host with history. */
  latestAll(): Promise<
    Array<{ hostId: number; state: StoredState; at: number }>
  >;
  /** Resolves the new row's id. */
  add(
    hostId: number,
    at: number,
    state: StoredState,
    down?: number,
  ): Promise<number>;
  setDown(id: number, down: number): Promise<void>;
}

interface Flap {
  rowId: number;
  since: number;
  upMs: number;
  downMs: number;
  savedDown: number;
}

interface HostState {
  /** The last reading, which is not the stored state while flapping. */
  state: StoredState | null;
  at: number;
  changes: number[];
  lastChange: number;
  flap?: Flap;
}

const measured = (state: StoredState | null) =>
  state === "online" || state === "offline";

export class StatusRecorder {
  private readonly hosts = new Map<number, HostState>();
  // One write at a time, so rows keep the order the checks came in.
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: RecorderStore,
    private readonly now: () => number = Date.now,
    private readonly warn: (error: unknown) => void = () => {},
  ) {}

  record(hostId: number, state: "online" | "offline" | "paused") {
    const at = this.now();
    return this.run(() => this.apply(hostId, state, at));
  }

  /**
   * After a start: everything since `lastAlive` was not watched. Hosts
   * without a later check stay "off".
   */
  markOff(lastAlive: number) {
    if (this.now() - lastAlive < OFF_GAP_MS) return Promise.resolve();
    return this.run(async () => {
      for (const row of await this.store.latestAll()) {
        if (row.state === "off" || row.state === "paused") continue;
        await this.store.add(row.hostId, Math.max(row.at, lastAlive), "off");
      }
      this.hosts.clear();
    });
  }

  /** Once a minute: saves what flapping hosts added up, and ends calm ones. */
  tick() {
    const at = this.now();
    return this.run(async () => {
      for (const [hostId, host] of this.hosts) {
        const flap = host.flap;
        if (!flap) continue;
        this.addTime(host, at);
        await this.saveFlap(flap);
        if (at - host.lastChange >= FLAP_CALM_MS && host.state) {
          host.flap = undefined;
          host.changes = [];
          await this.store.add(hostId, at, host.state);
        } else if (at - flap.since >= FLAP_WINDOW_MS) {
          host.flap = await this.newFlap(hostId, at, flap);
        }
      }
    });
  }

  forget(hostId: number) {
    this.hosts.delete(hostId);
  }

  private run(job: () => Promise<void>): Promise<void> {
    const next = this.queue.then(job).catch((error) => this.warn(error));
    this.queue = next;
    return next;
  }

  private async load(hostId: number): Promise<HostState> {
    let host = this.hosts.get(hostId);
    if (!host) {
      const row = await this.store.latest(hostId);
      host = {
        // What was read before a flapping stretch ended is not known.
        state: row?.state === "flapping" ? null : (row?.state ?? null),
        at: row?.at ?? 0,
        changes: [],
        lastChange: 0,
      };
      this.hosts.set(hostId, host);
    }
    return host;
  }

  private async apply(
    hostId: number,
    state: "online" | "offline" | "paused",
    at: number,
  ): Promise<void> {
    const host = await this.load(hostId);
    if (host.state === state) return;
    // A host that was never checked has nothing to pause.
    if (state === "paused" && host.state === null && !host.flap) return;

    if (host.flap) {
      this.addTime(host, at);
      if (state === "paused") {
        await this.saveFlap(host.flap);
        host.flap = undefined;
        host.changes = [];
        await this.store.add(hostId, at, state);
      } else {
        host.lastChange = at;
      }
      host.state = state;
      host.at = at;
      return;
    }

    const flipped = measured(host.state) && measured(state);
    host.state = state;
    host.at = at;
    if (flipped) {
      host.lastChange = at;
      host.changes = host.changes.filter((t) => at - t < FLAP_WINDOW_MS);
      host.changes.push(at);
      if (host.changes.length > FLAP_LIMIT) {
        const up = state === "online" ? 0 : 1;
        host.flap = {
          rowId: await this.store.add(hostId, at, "flapping", up),
          since: at,
          upMs: 0,
          downMs: 0,
          savedDown: up,
        };
        return;
      }
    }
    await this.store.add(hostId, at, state);
  }

  /** Counts the time since the last reading towards the flapping row. */
  private addTime(host: HostState, at: number): void {
    const flap = host.flap!;
    const ms = Math.max(0, at - Math.max(host.at, flap.since));
    if (host.state === "offline") flap.downMs += ms;
    else flap.upMs += ms;
    host.at = at;
  }

  private async saveFlap(flap: Flap): Promise<void> {
    const total = flap.upMs + flap.downMs;
    if (!total) return;
    const down = Math.round((flap.downMs / total) * 1000) / 1000;
    if (Math.abs(down - flap.savedDown) < 0.005) return;
    await this.store.setDown(flap.rowId, down);
    flap.savedDown = down;
  }

  private async newFlap(
    hostId: number,
    at: number,
    previous: Flap,
  ): Promise<Flap> {
    const down = previous.savedDown;
    return {
      rowId: await this.store.add(hostId, at, "flapping", down),
      since: at,
      upMs: 0,
      downMs: 0,
      savedDown: down,
    };
  }
}
