/**
 * The one Wake-on-LAN sender: the host menu, waking before a connection and
 * the plugin service all go through here, as the acting user.
 */

import { eq } from "drizzle-orm";
import {
  readWakeSettings,
  type WakeHostSettings,
} from "../../../types/wake-on-lan/host-settings.js";
import { createCurrentHostResolutionRepository } from "../../database/repositories/factory.js";
import { probeAllowedHostIds } from "../../hosts/connect-policy.js";
import { probeHost } from "../../plugins/ctx-probe.js";
import { hostStatusPort } from "../../plugins/host-status-provider.js";
import type { FeatureContext } from "../types.js";
import {
  buildMagicPacket,
  EVERYONE,
  localBroadcasts,
  sendPacket,
} from "./magic-packet.js";
import { NO_SENDER, relayScript } from "./relay.js";
import { devices } from "./tables.js";
import { getErrorMessage } from "../../utils/error-message.js";

/** A machine with a slow start can take minutes until its port answers. */
export const WAIT_MS = 5 * 60_000;
const PROBE_MS = 3_000;
const RELAY_MS = 20_000;
/** A client that did not ask for this long gave up; the next one starts over. */
const ASKED_MS = 20_000;
/** Retries this soon after it did not come up just try to connect. */
const GAVE_UP_MS = 2 * 60_000;

type WakeErrorCode =
  "noMac" | "noAccess" | "relayGone" | "relayFailed" | "relayTools" | "failed";

const WAKE_ERRORS: Record<WakeErrorCode, string> = {
  noMac: "This host has no MAC address",
  noAccess: "You need access to this host to wake it",
  relayGone: "The host it wakes through is gone, or you have no access to it",
  relayFailed: "The host it wakes through could not send the packet",
  relayTools: "The host it wakes through needs python3 or perl",
  failed: "The packet could not be sent",
};

export class WakeError extends Error {
  constructor(readonly code: WakeErrorCode) {
    super(WAKE_ERRORS[code]);
    this.name = "WakeError";
  }

  /** The text the UI shows for it. */
  get key(): string {
    return `features.wake-on-lan.errors.${this.code}`;
  }
}

/** A step of waking before a connection. */
export interface WakeStep {
  /** The host is on its way up: ask again in a moment. */
  waking: boolean;
  /** The packet went out in this step. */
  sent?: boolean;
  /** Why it goes on without the host being up. */
  problem?: string;
}

export interface Waker {
  settings(hostId: number): Promise<WakeHostSettings>;
  /** Throws a WakeError when the acting user can't wake the host. */
  check(hostId: number): Promise<WakeHostSettings>;
  send(hostId: number): Promise<void>;
  isUp(hostId: number, port?: number): Promise<boolean>;
  /**
   * Sends the packet once when the host asks for it and does not answer,
   * then says whether to keep waiting. A host whose port can't be checked
   * from here only gets the packet.
   */
  beforeConnect(
    hostId: number,
    options?: { port?: number; checkable?: boolean },
  ): Promise<WakeStep>;
}

export function createWaker(
  ctx: FeatureContext,
  deps: {
    sendPacket?: typeof sendPacket;
    probe?: typeof probeHost;
    now?: () => number;
    broadcasts?: () => string[];
  } = {},
): Waker {
  const send = deps.sendPacket ?? sendPacket;
  const probe = deps.probe ?? probeHost;
  const now = deps.now ?? Date.now;
  const broadcasts = deps.broadcasts ?? localBroadcasts;
  const table = ctx.db.define<{
    hostId: number;
    secureOnSealed: string | null;
  }>(devices);
  const waits = new Map<
    string,
    { until: number; asked: number; gaveUp?: boolean }
  >();

  const settings = async (hostId: number) =>
    readWakeSettings(await ctx.settings.getAll("host", hostId));

  /** The SecureON password the plugin saved, or none. */
  async function passwordFor(hostId: number): Promise<string | undefined> {
    const [row] = await ctx.db
      .client()
      .select()
      .from(table)
      .where(eq(table.hostId, hostId));
    if (!row?.secureOnSealed) return undefined;
    const password = await ctx.secrets.unseal(row.secureOnSealed);
    if (password !== null) return password;
    ctx.log.warn(`Could not open the SecureON password of host ${hostId}`);
    return undefined;
  }

  async function check(hostId: number): Promise<WakeHostSettings> {
    const userId = ctx.currentActor();
    if (
      !userId ||
      !(await ctx.hosts.checkAccess(hostId, "connect")).hasAccess ||
      !(await probeAllowedHostIds(userId, [hostId])).has(hostId)
    ) {
      throw new WakeError("noAccess");
    }
    const values = await settings(hostId);
    if (!values.macAddress) throw new WakeError("noMac");
    return values;
  }

  async function relayFor(syncId: string): Promise<number> {
    const id =
      await createCurrentHostResolutionRepository().findHostIdBySyncId(syncId);
    if (!id || !(await ctx.hosts.checkAccess(id, "connect")).hasAccess) {
      throw new WakeError("relayGone");
    }
    return id;
  }

  /** To the address set, or else out of every network card. */
  async function sendFromHere(
    packet: Buffer,
    { broadcastAddress, port }: WakeHostSettings,
  ): Promise<void> {
    const targets = broadcastAddress
      ? [broadcastAddress]
      : [...new Set([EVERYONE, ...broadcasts()])];
    const sent = await Promise.allSettled(
      targets.map((address) => send(packet, address, port)),
    );
    const failed = sent.filter((result) => result.status === "rejected");
    if (failed.length < sent.length) return;
    ctx.log.warn(`Could not send a wake packet: ${String(failed[0]?.reason)}`);
    throw new WakeError("failed");
  }

  async function sendWake(hostId: number): Promise<void> {
    const values = await check(hostId);
    const { port } = values;
    const packet = buildMagicPacket(
      values.macAddress,
      await passwordFor(hostId),
    );
    if (!values.wakeThrough) return sendFromHere(packet, values);
    const address = values.broadcastAddress || EVERYONE;
    const relay = await relayFor(values.wakeThrough);
    const result = await ctx.ssh
      .exec(relay, "sh -s", {
        stdin: relayScript(packet, address, port),
        purpose: "wake-on-lan",
        timeoutMs: RELAY_MS,
      })
      .catch((error: unknown) => {
        ctx.log.warn(
          `Could not wake host ${hostId} through host ${relay}: ${getErrorMessage(error)}`,
        );
        throw new WakeError("relayFailed");
      });
    if (result.code === NO_SENDER) throw new WakeError("relayTools");
    if (result.code !== 0) {
      ctx.log.warn(
        `Host ${relay} could not send a wake packet: ${result.stderr.trim().slice(0, 300)}`,
      );
      throw new WakeError("relayFailed");
    }
  }

  async function isUp(hostId: number, port?: number): Promise<boolean> {
    try {
      return await probe(hostId, {
        port: port ?? (await hostStatusPort(hostId)),
        timeoutMs: PROBE_MS,
      });
    } catch {
      return false;
    }
  }

  return {
    settings,
    check,
    send: sendWake,
    isUp,

    async beforeConnect(hostId, { port, checkable = true } = {}) {
      const values = await settings(hostId);
      if (!values.wakeOnConnect || !values.macAddress) return { waking: false };
      if (!(await ctx.rbac.has("send"))) return { waking: false };
      const key = `${ctx.currentActor()}:${hostId}:${port ?? ""}`;
      if (checkable && (await isUp(hostId, port))) {
        waits.delete(key);
        return { waking: false };
      }
      for (const [other, wait] of waits) {
        const kept = wait.gaveUp ? GAVE_UP_MS : ASKED_MS;
        if (now() - wait.asked >= kept) waits.delete(other);
      }
      const wait = waits.get(key);
      if (wait?.gaveUp) return { waking: false };
      if (wait) {
        wait.asked = now();
        if (now() < wait.until) return { waking: true };
        wait.gaveUp = true;
        return { waking: false, problem: "The host did not come up" };
      }
      try {
        await sendWake(hostId);
      } catch (error) {
        return {
          waking: false,
          problem: error instanceof WakeError ? error.message : "Wake failed",
        };
      }
      if (!checkable) return { waking: false, sent: true };
      waits.set(key, { until: now() + WAIT_MS, asked: now() });
      return { waking: true, sent: true };
    },
  };
}

let active: Waker | null = null;

/** The running feature's sender, null while Wake-on-LAN is off. */
export function wakeOnLan(): Waker | null {
  return active;
}

export function setWakeOnLan(waker: Waker | null): void {
  active = waker;
}
