import { afterEach, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
afterEach(() => vi.useRealTimers());

it("leaves the session with its new owner", () => {
  const { session, socket, message } = fixture();
  session.sessionId = "old";
  message("sessionTakenOver");
  expect(session.sessionId).toBeNull();
  expect(session.shouldNotReconnect).toBe(true);
  expect(socket.close).toHaveBeenCalledOnce();
  expect(session.state.connectionError).toBe("terminal.sessionTakenOver");
});
