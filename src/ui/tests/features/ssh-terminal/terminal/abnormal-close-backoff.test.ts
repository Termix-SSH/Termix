import { afterEach, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
afterEach(() => vi.useRealTimers());

import { onClose } from "../../../../features/ssh-terminal/terminal/session/connection";
it.each([
  [true, 0],
  [false, 2],
  [false, 0],
] as const)(
  "backs off after a lost session or retry (%s, %s)",
  (wasConnected, attempts) => {
    vi.useFakeTimers();
    const { session } = fixture();
    session.wasConnected = wasConnected;
    session.reconnectAttempts = attempts;
    onClose(session, { code: 1006 } as CloseEvent);
    expect(session.reconnectTimer !== null).toBe(wasConnected || attempts > 0);
    expect(session.shouldNotReconnect).toBe(!wasConnected && attempts === 0);
    session.props.isVisible = true;
    session.ws = null;
    const fit = vi.spyOn(session, "fitTerminal");
    session.autoConnect();
    expect(fit).not.toHaveBeenCalled();
  },
);
