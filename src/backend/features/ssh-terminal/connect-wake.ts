import { WebSocket } from "ws";
import { wakeOnLan } from "../wake-on-lan/waker.js";
import type {
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";

export const WAKE_POLL_MS = 3_000;

/**
 * Wakes a host that has "Wake before connecting" on and waits for its SSH
 * port. False when the tab closed meanwhile.
 */
export async function wakeBeforeConnect(
  c: TerminalConnection,
  a: ConnectAttempt,
  pollMs = WAKE_POLL_MS,
): Promise<boolean> {
  const waker = wakeOnLan();
  const hostId = a.serverHostId;
  if (!waker || hostId == null) return true;
  const target = {
    port: a.resolvedHostData?.port ?? a.port,
    // A tunnel or a proxy answers in place of the host.
    checkable: !a.cloudflareTunnelEnabled && !a.resolvedHostData?.useSocks5,
  };
  // The browser stops its own timer while it waits.
  const log = (level: string, message: string, waiting: boolean) =>
    a.sendLog("wake", level, message, { waiting });

  let waited = false;
  for (;;) {
    const step = await waker.beforeConnect(hostId, target);
    if (c.ws.readyState !== WebSocket.OPEN || c.sshConn !== a.pendingConn) {
      clearTimeout(a.connectionTimeout);
      return false;
    }
    if (step.problem) log("warning", step.problem, false);
    else if (step.waking && !waited) {
      log("info", "Wake packet sent, waiting for the host to answer", true);
    } else if (!step.waking && waited) {
      log("success", "The host is up", false);
    } else if (step.sent) log("info", "Wake packet sent", false);

    if (!step.waking) break;
    waited = true;
    clearTimeout(a.connectionTimeout);
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  if (waited) {
    a.connectionTimeout = setTimeout(a.onConnectionTimeout, 120_000);
  }
  return true;
}
