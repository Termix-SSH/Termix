import type { Duplex } from "node:stream";
import type { Client } from "ssh2";
import { endQuietly } from "../utils/end-quietly.js";

const CLOSE_GRACE_MS = 5000;

/**
 * Ends an SSH connection. A server that is gone or never hangs up would keep
 * the socket open for minutes, so it is dropped after a short wait.
 */
export function closeClient(
  client: Client | null | undefined,
  graceMs = CLOSE_GRACE_MS,
): void {
  if (!client) return;
  const sock = (client as unknown as { _sock?: Duplex })._sock;
  endQuietly(client);
  if (!sock || sock.destroyed || typeof sock.once !== "function") return;
  const timer = setTimeout(() => sock.destroy(), graceMs);
  timer.unref();
  sock.once("close", () => clearTimeout(timer));
}
