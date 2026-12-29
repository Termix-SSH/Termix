/**
 * The time a host is down because someone restarted it here. Alerts stay
 * quiet, and online history leaves the time out.
 */
import {
  planOutage,
  type MaintenanceSource,
  type MaintenanceWindow,
} from "../../../hosts/maintenance.js";
import type { FeatureContext } from "../../types.js";

const KEY = "planned-outages";
/** Online history goes back at most this far. */
const KEEP_MS = 90 * 24 * 60 * 60_000;
const KEEP_COUNT = 2000;

/** `off` marks a host that was shut down and stays off until it is seen again. */
type Outage = [hostId: number, from: number, to: number, off?: "off"];

/** After this long a host that was shut down counts as offline again. */
const OFF_MS = 30 * 24 * 60 * 60_000;

export class PlannedOutages {
  private saved: Outage[] | null = null;

  constructor(private readonly kv: Pick<FeatureContext["kv"], "get" | "set">) {}

  private async all(): Promise<Outage[]> {
    if (!this.saved) {
      const found = await this.kv.get(KEY);
      this.saved ??= Array.isArray(found) ? (found as Outage[]) : [];
    }
    return this.saved;
  }

  /** Starts one, or moves the end of the one that began then. */
  async set(
    hostId: number,
    from: number,
    until: number,
    off?: "off",
  ): Promise<void> {
    planOutage(hostId, until);
    const entry: Outage = off
      ? [hostId, from, until, off]
      : [hostId, from, until];
    const kept = (await this.all()).filter(
      ([id, start, end]) =>
        end > Date.now() - KEEP_MS && !(id === hostId && start === from),
    );
    this.saved = [...kept, entry].slice(-KEEP_COUNT);
    await this.kv.set(KEY, this.saved);
  }

  /** The host stays down, so from now on it counts and alerts again. */
  async end(hostId: number, from: number): Promise<void> {
    await this.set(hostId, from, Date.now());
    planOutage(hostId, null);
  }

  /** The host was shut down, so being offline is no news until it is back. */
  async stayOff(hostId: number, from: number): Promise<void> {
    await this.set(hostId, from, Date.now() + OFF_MS, "off");
  }

  /** The host answers again. */
  async back(hostId: number): Promise<void> {
    for (const [id, from, to, off] of await this.all()) {
      if (id === hostId && off && to > Date.now()) await this.end(id, from);
    }
  }

  /** What was planned before Termix restarted still counts. */
  async restore(): Promise<void> {
    for (const [hostId, , to] of await this.all()) {
      if (to > Date.now()) planOutage(hostId, to);
    }
  }

  readonly source: MaintenanceSource = async (hostIds, from, to) => {
    const wanted = new Set(hostIds);
    const found = new Map<number, MaintenanceWindow[]>();
    for (const [hostId, start, end] of await this.all()) {
      if (!wanted.has(hostId) || end <= from || start >= to) continue;
      found.set(hostId, [
        ...(found.get(hostId) ?? []),
        { from: start, to: end },
      ]);
    }
    return found;
  };
}
