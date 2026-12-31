import type { SessionBase } from "./session-base";
import { CONNECT_TIMEOUT_MS } from "./session-types";

/**
 * Clears what a failed connect left. A session that may still run keeps its
 * screen until the server sends it again.
 */
export function clearUnlessKept(s: SessionBase): void {
  if (s.sessionId || s.isAttachingSession || s.keepScrollback) return;
  s.term?.clear();
}

export function armConnectTimer(s: SessionBase): void {
  s.clearConnectTimer();
  s.connectTimer = setTimeout(() => {
    const st = s.state;
    if (
      !st.isConnected &&
      !st.mfa &&
      s.connectTimeoutHolds === 0 &&
      !st.connectionError
    ) {
      clearUnlessKept(s);
      const message = s.t("terminal.connectionTimeout");
      s.setError(message);
      s.log({ type: "error", stage: "connection", message });
      s.ws?.close();
      if (s.reconnectAttempts > 0) {
        s.attemptReconnection();
      } else {
        s.set({ isConnecting: false });
        s.shouldNotReconnect = true;
      }
    }
  }, CONNECT_TIMEOUT_MS);
}
