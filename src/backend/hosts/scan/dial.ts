/** The two ways a scan reaches a port: from here, or through an SSH host. */

import { connect } from "node:net";
import type { Duplex } from "node:stream";
import { connectHost } from "../connect/connect-host.js";
import { ScanRefused } from "./targets.js";

export interface Dialer {
  /** Resolves null when nothing listens or nothing answers in time. */
  open(address: string, port: number): Promise<Duplex | null>;
  concurrency: number;
  /** Set once the path itself is gone, so the rest is not worth trying. */
  failure(): ScanRefused | null;
  close(): void;
}

export function directDialer(timeoutMs = 1500): Dialer {
  return {
    concurrency: 64,
    failure: () => null,
    close: () => {},
    open: (address, port) =>
      new Promise((resolve) => {
        const socket = connect({ host: address, port });
        const fail = () => {
          clearTimeout(timer);
          socket.destroy();
          resolve(null);
        };
        const timer = setTimeout(fail, timeoutMs);
        socket.once("error", fail);
        socket.once("connect", () => {
          clearTimeout(timer);
          socket.off("error", fail);
          socket.on("error", () => {});
          resolve(socket);
        });
      }),
  };
}

/** SSH_OPEN_ADMINISTRATIVELY_PROHIBITED: the server does not forward. */
const PROHIBITED = 1;

/** Forwarded TCP connects, so nothing is needed on the host itself. */
export async function sshDialer(
  hostId: number,
  userId: string,
  timeoutMs = 4000,
): Promise<Dialer> {
  const connection = await connectHost(hostId, {
    userId,
    purpose: "network-scan",
    profile: "forward",
  }).catch(() => {
    throw new ScanRefused("connectFailed");
  });
  let failed: ScanRefused | null = null;
  let closed = false;
  connection.client.on("close", () => {
    if (!closed) failed ??= new ScanRefused("connectionLost");
  });
  connection.client.on("error", () => {});
  return {
    concurrency: 32,
    failure: () => failed,
    close: () => {
      closed = true;
      connection.dispose();
    },
    open: (address, port) =>
      new Promise((resolve) => {
        let late = false;
        const timer = setTimeout(() => {
          late = true;
          resolve(null);
        }, timeoutMs);
        const answered = (error: unknown, stream?: Duplex) => {
          clearTimeout(timer);
          if (error) {
            if ((error as { reason?: number }).reason === PROHIBITED) {
              failed = new ScanRefused("forwardingRefused");
            }
            return resolve(null);
          }
          if (late) return void stream?.destroy();
          resolve(stream ?? null);
        };
        try {
          connection.client.forwardOut("127.0.0.1", 0, address, port, answered);
        } catch {
          answered(new Error("not connected"));
        }
      }),
  };
}
