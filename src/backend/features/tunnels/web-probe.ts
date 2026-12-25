import net from "node:net";
import type { Duplex } from "node:stream";
import tls from "node:tls";

export type WebScheme = "http" | "https";

const PROBE_MS = 3000;

/** The address to dial for something listening on an address. */
export function dialAddress(listen: string): string {
  if (!listen || listen === "0.0.0.0" || listen === "*") return "127.0.0.1";
  return listen === "::" ? "::1" : listen;
}

export function openTcp(host: string, port: number): () => Promise<Duplex> {
  return () =>
    new Promise((resolve, reject) => {
      const socket = net.connect({ host, port });
      socket.setTimeout(PROBE_MS, () => socket.destroy(new Error("timeout")));
      socket.once("error", reject);
      socket.once("connect", () => resolve(socket));
    });
}

/** Runs one question over a new stream, with a time limit. */
async function ask(
  open: () => Promise<Duplex>,
  run: (stream: Duplex, answer: (value: boolean) => void) => void,
): Promise<boolean> {
  const stream = await open();
  return new Promise((resolve) => {
    const answer = (value: boolean) => {
      clearTimeout(timer);
      stream.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => answer(false), PROBE_MS);
    stream.on("error", () => answer(false));
    stream.on("close", () => answer(false));
    run(stream, answer);
  });
}

/**
 * Whether a port speaks https or http, or neither. Only a greeting and a HEAD
 * of the root are sent, so it is safe to ask any service.
 */
export async function guessScheme(
  open: () => Promise<Duplex>,
): Promise<WebScheme | null> {
  try {
    const secure = await ask(open, (stream, answer) => {
      // Only the protocol is being asked, nothing is trusted or sent.
      const socket = tls.connect({
        socket: stream,
        rejectUnauthorized: false,
      });
      socket.once("secureConnect", () => answer(true));
      socket.once("error", () => answer(false));
    });
    if (secure) return "https";
    const plain = await ask(open, (stream, answer) => {
      stream.once("data", (chunk: Buffer) =>
        answer(chunk.subarray(0, 5).toString("latin1") === "HTTP/"),
      );
      stream.write(
        "HEAD / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
      );
    });
    return plain ? "http" : null;
  } catch {
    return null;
  }
}
