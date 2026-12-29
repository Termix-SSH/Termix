/** The two ways a scan reaches a port: from here, or through an SSH host. */

import { connect } from "node:net";
import type { Duplex } from "node:stream";
import type { Client } from "ssh2";
import type { PortState } from "../../../types/host-check.js";
import { getErrorMessage } from "../../utils/error-message.js";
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

type DialResult = { stream: Duplex } | { failed: Exclude<PortState, "open"> };

const UNREACHABLE = new Set([
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EHOSTDOWN",
  "EADDRNOTAVAIL",
]);

/** Opens a port from here and says why when it can't. */
export function dialDirect(
  address: string,
  port: number,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<DialResult> {
  return new Promise((resolve) => {
    const socket = connect({ host: address, port, signal });
    const fail = (failed: Exclude<PortState, "open">) => {
      clearTimeout(timer);
      socket.destroy();
      resolve({ failed });
    };
    const onError = (error: NodeJS.ErrnoException) => {
      const code = error.code ?? "";
      if (code === "ECONNREFUSED" || code === "ECONNRESET") fail("refused");
      else fail(UNREACHABLE.has(code) ? "unreachable" : "noAnswer");
    };
    const timer = setTimeout(() => fail("noAnswer"), timeoutMs);
    socket.once("error", onError);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.off("error", onError);
      socket.on("error", () => {});
      resolve({ stream: socket });
    });
  });
}

export function directDialer(timeoutMs = 1500): Dialer {
  return {
    concurrency: 64,
    failure: () => null,
    close: () => {},
    open: async (address, port) => {
      const result = await dialDirect(address, port, timeoutMs);
      return "stream" in result ? result.stream : null;
    },
  };
}

/** SSH_OPEN_ADMINISTRATIVELY_PROHIBITED: the server does not forward. */
const PROHIBITED = 1;

/** OpenSSH passes on what its own connect said. */
function forwardFailure(error: unknown): Exclude<PortState, "open"> {
  if ((error as { reason?: number }).reason === PROHIBITED) {
    return "forwardingRefused";
  }
  const text = getErrorMessage(error);
  if (/refused/i.test(text)) return "refused";
  if (/no route|unreachable/i.test(text)) return "unreachable";
  if (/not known|name resolution|no address associated/i.test(text)) {
    return "nameUnknown";
  }
  return "noAnswer";
}

/** Opens a port from the far end of an SSH connection. */
export function dialThrough(
  client: Pick<Client, "forwardOut">,
  address: string,
  port: number,
  timeoutMs: number,
): Promise<DialResult> {
  return new Promise((resolve) => {
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      resolve({ failed: "noAnswer" });
    }, timeoutMs);
    const answered = (error: unknown, stream?: Duplex) => {
      clearTimeout(timer);
      if (late) return void stream?.destroy();
      if (error || !stream) return resolve({ failed: forwardFailure(error) });
      resolve({ stream });
    };
    try {
      client.forwardOut("127.0.0.1", 0, address, port, answered);
    } catch {
      answered(new Error("not connected"));
    }
  });
}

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
    open: async (address, port) => {
      const result = await dialThrough(
        connection.client,
        address,
        port,
        timeoutMs,
      );
      if ("stream" in result) return result.stream;
      if (result.failed === "forwardingRefused") {
        failed = new ScanRefused("forwardingRefused");
      }
      return null;
    },
  };
}
