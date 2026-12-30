/**
 * Turns status changes into alerts for the host's owner.
 *
 * The last state told about is saved, so a restart neither repeats an alert
 * nor loses a change that happened while Termix was down. Hosts that drop
 * together (Termix's own network, a switch) make one alert, and a host that
 * keeps going up and down is reported once until it settles.
 */

import { eq } from "drizzle-orm";
import type { PluginNotification } from "../../plugins/sdk/backend.js";
import { hosts } from "../../database/db/schema.js";
import { maintenanceWindows, outagePlanned } from "../../hosts/maintenance.js";
import { getErrorMessage } from "../../utils/error-message.js";
import type { FeatureContext } from "../types.js";
import { TOPIC_PROBLEM_RESOLVED } from "../shared/problems.js";
import type { HostStatusPayload } from "./status-service.js";

const KEY = "alert-state";
export const ALERT_TICK_MS = 5_000;
/** Hosts that drop together are found over a few checks. */
const QUIET_MS = 10_000;
const MAX_WAIT_MS = 60_000;
/** After a start or a sleep the network may not be back yet. */
const SETTLE_MS = 90_000;
const SLEPT_MS = 2 * 60_000;
/** This many at once become one alert. */
const GROUP_FROM = 5;
const GROUP_JOIN_MS = 2 * 60_000;
const GROUP_BACK_MS = 5 * 60_000;
/** This many outages in an hour is a host that flaps. */
const FLAP_OUTAGES = 4;
const FLAP_WINDOW_MS = 60 * 60_000;
const STEADY_MS = 15 * 60_000;
const NAMED = 20;

/** A host seen down that has not been told about yet. */
interface Waiting {
  owner: string;
  since: number;
  notBefore: number;
}

/** The one alert standing for many hosts. */
interface Group {
  owner: string;
  key: string;
  down: number[];
  lastAdded: number;
  /** When the first of them came back. */
  backSince: number | null;
  total: number;
}

interface Flapping {
  owner: string;
  online: boolean;
  changedAt: number;
}

interface Saved {
  hosts: Record<string, boolean>;
  groups: Group[];
}

export class StatusAlerter {
  private readonly told = new Map<number, boolean>();
  private readonly waiting = new Map<number, Waiting>();
  private readonly groups = new Map<string, Group>();
  private readonly flapping = new Map<number, Flapping>();
  private readonly outages = new Map<number, number[]>();
  private queue: Promise<unknown> = Promise.resolve();
  private sending: Promise<unknown>[] = [];
  private lastTick = Date.now();
  private wokeAt = 0;
  private changed = false;

  constructor(
    private readonly ctx: FeatureContext,
    /** How many of a person's hosts are being checked. */
    private readonly checked: (owner: string) => number = () => Infinity,
  ) {}

  async load(): Promise<void> {
    const saved = (await this.ctx.kv.get(KEY)) as Saved | null | undefined;
    for (const [id, online] of Object.entries(saved?.hosts ?? {})) {
      this.told.set(Number(id), !!online);
    }
    for (const group of saved?.groups ?? []) {
      this.groups.set(group.owner, group);
    }
  }

  /** A host's first reading, or a change. Resolves once its alerts went out. */
  change(payload: HostStatusPayload): Promise<void> {
    return this.run(() => this.onChange(payload));
  }

  /** The host is gone or no longer checked, so nothing about it is open. */
  forget(hostId: number): Promise<void> {
    return this.run(async () => {
      this.waiting.delete(hostId);
      this.flapping.delete(hostId);
      this.outages.delete(hostId);
      for (const group of this.groups.values()) {
        if (!group.down.includes(hostId)) continue;
        group.down = group.down.filter((id) => id !== hostId);
        group.total--;
        if (!group.down.length) this.endGroup(group);
      }
      const online = this.told.get(hostId);
      if (online === undefined) return;
      if (!online) this.resolved(`host-status:${hostId}`);
      this.told.delete(hostId);
      this.changed = true;
    });
  }

  /** Sends what waited long enough. */
  tick(): Promise<void> {
    return this.run(async () => {
      const now = Date.now();
      if (now - this.lastTick > SLEPT_MS) this.wokeAt = now;
      this.lastTick = now;
      await this.flushWaiting(now);
      this.closeGroups(now);
      await this.settleFlapping(now);
    });
  }

  /** One decision at a time; the sending itself happens side by side. */
  private async run(step: () => Promise<void>): Promise<void> {
    const done = this.queue.then(async () => {
      await step();
      await this.save();
      return this.sending.splice(0);
    });
    this.queue = done.catch(() => undefined);
    await Promise.all(await done);
  }

  private async save(): Promise<void> {
    if (!this.changed) return;
    this.changed = false;
    const saved: Saved = {
      hosts: Object.fromEntries(this.told),
      groups: [...this.groups.values()],
    };
    await this.ctx.kv.set(KEY, saved);
  }

  private note(hostId: number, online: boolean): void {
    if (this.told.get(hostId) === online) return;
    this.told.set(hostId, online);
    this.changed = true;
  }

  private resolved(key: string): void {
    this.ctx.events.emit(TOPIC_PROBLEM_RESOLVED, { key });
  }

  private async onChange(payload: HostStatusPayload): Promise<void> {
    const { hostId, online, previous, ownerUserId: owner } = payload;
    const before =
      this.told.get(hostId) ??
      (previous === null ? undefined : previous === "online");
    this.waiting.delete(hostId);
    if (before === undefined) {
      // The first sight of a host has nothing to compare with.
      this.note(hostId, online);
      if (online) this.resolved(`host-status:${hostId}`);
      return;
    }
    this.note(hostId, before);
    const flap = this.flapping.get(hostId);
    if (flap) {
      if (flap.online !== online) flap.changedAt = Date.now();
      flap.online = online;
      return;
    }
    if (before === online) {
      if (online && previous === null) this.resolved(`host-status:${hostId}`);
      return;
    }
    if (await this.muted(hostId)) {
      // Stored quietly at once, while the window it falls in still runs.
      await this.sendHost(hostId, owner, online, true);
      return;
    }
    if (online) await this.cameBack(hostId, owner);
    else this.wentDown(hostId, owner, previous === null);
  }

  private wentDown(hostId: number, owner: string, firstReading: boolean): void {
    const now = Date.now();
    const settling = firstReading || now - this.wokeAt < SETTLE_MS;
    this.waiting.set(hostId, {
      owner,
      since: now,
      notBefore: settling ? now + SETTLE_MS : now,
    });
  }

  private async cameBack(hostId: number, owner: string): Promise<void> {
    const group = this.groups.get(owner);
    if (!group?.down.includes(hostId)) {
      await this.sendHost(hostId, owner, true);
      return;
    }
    this.note(hostId, true);
    group.down = group.down.filter((id) => id !== hostId);
    group.backSince ??= Date.now();
    this.changed = true;
    if (!group.down.length) this.endGroup(group);
  }

  private async muted(hostId: number): Promise<boolean> {
    const now = Date.now();
    if (outagePlanned(hostId, now)) return true;
    const windows = await maintenanceWindows([hostId], now, now + 1);
    return !!windows.get(hostId)?.some((w) => w.from <= now && w.to > now);
  }

  /** Each person's hosts that have been down long enough to tell. */
  private async flushWaiting(now: number): Promise<void> {
    const owners = new Map<string, [number, Waiting][]>();
    for (const entry of this.waiting) {
      if (entry[1].notBefore > now) continue;
      const list = owners.get(entry[1].owner) ?? [];
      list.push(entry);
      owners.set(entry[1].owner, list);
    }
    for (const [owner, list] of owners) {
      const times = list.map(([, w]) => w.since);
      const stillArriving =
        now - Math.max(...times) < QUIET_MS &&
        now - Math.min(...times) < MAX_WAIT_MS;
      if (stillArriving) continue;
      for (const [hostId] of list) this.waiting.delete(hostId);
      await this.tellDown(
        owner,
        list.map(([hostId]) => hostId),
        now,
      );
    }
  }

  private async tellDown(
    owner: string,
    hostIds: number[],
    now: number,
  ): Promise<void> {
    const open = this.groups.get(owner);
    const sameTrouble =
      !!open && open.backSince === null && now - open.lastAdded < GROUP_JOIN_MS;
    const many =
      hostIds.length >= GROUP_FROM ||
      (hostIds.length > 1 && hostIds.length >= this.checked(owner));
    if (!sameTrouble && !many) {
      for (const hostId of hostIds) await this.sendHost(hostId, owner, false);
      return;
    }
    const group = open ?? {
      owner,
      key: `host-status:many:${owner}:${now}`,
      down: [],
      lastAdded: now,
      backSince: null,
      total: 0,
    };
    this.groups.set(owner, group);
    for (const hostId of hostIds) this.note(hostId, false);
    group.down.push(...hostIds);
    group.total += hostIds.length;
    group.lastAdded = now;
    group.backSince = null;
    this.changed = true;
    if (sameTrouble) return;
    await this.sendGroup(group, hostIds);
  }

  private closeGroups(now: number): void {
    for (const group of [...this.groups.values()]) {
      if (group.backSince === null) continue;
      if (now - group.backSince >= GROUP_BACK_MS) this.endGroup(group);
    }
  }

  /** Says who is back. Hosts still down are then told about on their own. */
  private endGroup(group: Group): void {
    this.groups.delete(group.owner);
    this.changed = true;
    const left = group.down;
    const back = group.total - left.length;
    // The message that says so closes the alert. Closing it first would leave
    // no way to know which channels heard about it.
    if (back <= 0) this.resolved(group.key);
    else {
      this.send({
        title: `${back} ${back === 1 ? "host is" : "hosts are"} back online`,
        body: left.length
          ? `${left.length} ${left.length === 1 ? "is" : "are"} still offline.`
          : undefined,
        severity: "success",
        category: "host-status.online",
        audience: { userId: group.owner },
        context: { resolvesKey: group.key },
      });
    }
    for (const hostId of left) {
      this.note(hostId, true);
      this.waiting.set(hostId, {
        owner: group.owner,
        since: Date.now() - MAX_WAIT_MS,
        notBefore: 0,
      });
    }
  }

  private async settleFlapping(now: number): Promise<void> {
    for (const [hostId, flap] of this.flapping) {
      if (now - flap.changedAt < STEADY_MS) continue;
      this.flapping.delete(hostId);
      this.outages.delete(hostId);
      await this.sendHost(hostId, flap.owner, flap.online);
    }
  }

  private async sendHost(
    hostId: number,
    owner: string,
    online: boolean,
    muted = false,
  ): Promise<void> {
    this.note(hostId, online);
    const name = await this.hostName(hostId);
    // A planned outage says nothing about how steady the host is.
    const flaps = !online && !muted && this.countOutage(hostId) >= FLAP_OUTAGES;
    if (flaps) {
      this.flapping.set(hostId, { owner, online, changedAt: Date.now() });
    }
    const problem = `host-status:${hostId}`;
    let title = online ? `${name} is back online` : `${name} is offline`;
    if (flaps) title = `${name} keeps going up and down`;
    this.send({
      title,
      body: flaps
        ? "It went offline several times within an hour. The next alert comes once it has stayed the same for 15 minutes."
        : undefined,
      severity: online ? "success" : "critical",
      category: online ? "host-status.online" : "host-status.offline",
      audience: { userId: owner },
      dedupeKey: `${problem}:${flaps ? "flapping" : online ? "online" : "offline"}`,
      context: {
        hostId,
        hostName: name,
        ...(online ? { resolvesKey: problem } : { problemKey: problem }),
      },
    });
  }

  private countOutage(hostId: number): number {
    const now = Date.now();
    const recent = (this.outages.get(hostId) ?? []).filter(
      (at) => now - at < FLAP_WINDOW_MS,
    );
    recent.push(now);
    this.outages.set(hostId, recent);
    return recent.length;
  }

  private async sendGroup(group: Group, hostIds: number[]): Promise<void> {
    const names: string[] = [];
    for (const hostId of hostIds.slice(0, NAMED)) {
      names.push(await this.hostName(hostId));
    }
    const more = hostIds.length - names.length;
    this.send({
      title: `${group.down.length} hosts went offline together`,
      body: `${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}.\nThe network Termix runs on may be the cause. Hosts that drop right after are not listed one by one.`,
      severity: "critical",
      category: "host-status.offline",
      audience: { userId: group.owner },
      context: { problemKey: group.key },
    });
  }

  private send(notification: PluginNotification): void {
    this.sending.push(this.deliver(notification));
  }

  private async deliver(notification: PluginNotification): Promise<void> {
    try {
      if ((await this.ctx.settings.get<boolean>("alertOnOffline")) === false) {
        const ended = notification.context?.resolvesKey;
        if (typeof ended === "string") this.resolved(ended);
        return;
      }
      await this.ctx.notify.send(notification);
    } catch (error) {
      this.ctx.log.warn(
        `Could not send a host status alert: ${getErrorMessage(error)}`,
      );
    }
  }

  private async hostName(hostId: number): Promise<string> {
    try {
      const rows = await this.ctx.db
        .client()
        .select({ name: hosts.name })
        .from(hosts)
        .where(eq(hosts.id, hostId))
        .limit(1);
      if (rows[0]?.name) return rows[0].name;
    } catch {
      // The id is enough.
    }
    return `#${hostId}`;
  }
}
