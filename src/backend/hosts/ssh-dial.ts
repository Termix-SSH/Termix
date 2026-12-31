/**
 * The first step to a host without a proxy or jump host in front: name
 * lookup, port knocking, and trying the next address when one is dead.
 */
import net from "node:net";
import type { Client, ClientChannel } from "ssh2";
import { systemLogger } from "../logging/logger.js";
import { noteTransport } from "./connect/connection-details.js";
import { resolveHostForSshConnect, stripIpv6Brackets } from "./ssh-dns.js";
import type { HostIpFamily } from "./ssh-options.js";
import { performPortKnocking } from "./terminal-auth-helpers.js";

const FORWARD_TIMEOUT_MS = 30_000;
/** Long enough for two lost SYN packets on a slow line. */
const NEXT_ADDRESS_MS = 5000;
const LAST_ADDRESS_MS = 20_000;
const MAX_ADDRESSES = 6;

type KnockSequence = Parameters<typeof performPortKnocking>[1];

interface DirectTarget {
  id?: number;
  ip: string;
  port: number;
  family?: HostIpFamily;
  knocks?: unknown;
  /** Looked up already, in the order to try. */
  addresses?: string[];
  /** Leaves the name for the socket to look up. */
  resolveDns?: boolean;
}

export async function knock(target: {
  id?: number;
  ip: string;
  knocks?: unknown;
}): Promise<void> {
  if (!Array.isArray(target.knocks) || target.knocks.length === 0) return;
  try {
    await performPortKnocking(
      stripIpv6Brackets(target.ip),
      target.knocks as KnockSequence,
    );
  } catch {
    systemLogger.warn("Port knocking failed, attempting connection anyway", {
      operation: "port_knock",
      hostId: target.id,
    });
  }
}

function dial(
  address: string,
  port: number,
  timeoutMs: number,
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: address, port });
    const fail = (error: Error) => {
      clearTimeout(timer);
      socket.on("error", () => undefined);
      socket.destroy();
      reject(error);
    };
    const timer = setTimeout(
      () =>
        fail(
          Object.assign(new Error(`connect ETIMEDOUT ${address}:${port}`), {
            code: "ETIMEDOUT",
            syscall: "connect",
          }),
        ),
      timeoutMs,
    );
    socket.once("error", fail);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.off("error", fail);
      // ssh2 listens once it starts.
      socket.on("error", () => undefined);
      resolve(socket);
    });
  });
}

/**
 * Points config at the host. With one address ssh2 dials it. With several,
 * the first that answers is dialed here and set as config.sock.
 */
export async function routeDirect(
  config: { host?: unknown; sock?: unknown },
  target: DirectTarget,
): Promise<void> {
  let addresses = target.addresses?.length ? target.addresses : null;
  if (!addresses && target.resolveDns !== false) {
    ({ addresses } = await resolveHostForSshConnect(target.ip, target.family));
  }
  if (!addresses || addresses.length === 1) {
    if (addresses) config.host = addresses[0];
    await knock({ ...target, ip: addresses?.[0] ?? target.ip });
    return;
  }

  let firstError: unknown = null;
  const tried = addresses.slice(0, MAX_ADDRESSES);
  for (const [index, address] of tried.entries()) {
    await knock({ ...target, ip: address });
    try {
      const last = index === tried.length - 1;
      config.sock = await dial(
        address,
        target.port,
        last ? LAST_ADDRESS_MS : NEXT_ADDRESS_MS,
      );
      config.host = address;
      return;
    } catch (error) {
      firstError ??= error;
    }
  }
  throw firstError;
}

/** A stream to the address through an open SSH connection. */
export function forwardThrough(
  through: Client,
  ip: string,
  port: number,
  timeoutMs = FORWARD_TIMEOUT_MS,
): Promise<ClientChannel> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (act: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      through.off("close", onClose);
      act();
    };
    const onClose = () =>
      finish(() => reject(new Error("The jump host closed the connection")));
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(new Error("The jump host got no answer from the next host")),
        ),
      timeoutMs,
    );
    through.once("close", onClose);
    try {
      through.forwardOut(
        "127.0.0.1",
        0,
        stripIpv6Brackets(ip),
        port,
        (error, stream) => {
          if (settled) {
            stream?.destroy();
            return;
          }
          finish(() => {
            if (error) return reject(error);
            noteTransport(stream, { kind: "jump", through });
            resolve(stream);
          });
        },
      );
    } catch (error) {
      finish(() => reject(error));
    }
  });
}
