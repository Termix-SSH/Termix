import type { TerminalConnection } from "./terminal-connection.js";

export function cleanupAuthState(
  c: TerminalConnection,
  timeoutId?: NodeJS.Timeout,
) {
  if (timeoutId) {
    clearTimeout(timeoutId);
  }

  if (c.totpTimeout) {
    clearTimeout(c.totpTimeout);
    c.totpTimeout = null;
  }

  if (c.browserSignInTimeout) {
    clearTimeout(c.browserSignInTimeout);
    c.browserSignInTimeout = null;
  }

  c.sshStream = null;
  c.sshConn = null;
  c.lastJumpClient = null;

  resetConnectionState(c);
  c.isCleaningUp = false;
  c.isAwaitingAuthCredentials = false;
}

export function resetConnectionState(c: TerminalConnection) {
  c.isConnecting = false;
  c.isConnected = false;
  c.isKeyboardInteractive = false;
  c.keyboardInteractiveFinish = null;
  c.totpPromptSent = false;
  c.browserSignInId = null;
}
