import { afterEach, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
afterEach(() => vi.useRealTimers());

it.each([true, false])(
  "preserves scrollback only for a dropped session (%s)",
  (keep) => {
    vi.useFakeTimers();
    const { session, term } = fixture();
    const clear = vi.spyOn(term, "clear");
    const connect = vi.spyOn(session, "connectToHost").mockResolvedValue();
    session.keepScrollback = keep;
    session.attemptReconnection();
    vi.advanceTimersByTime(2000);
    expect(clear.mock.calls.length > 0).toBe(!keep);
    expect(connect).toHaveBeenCalledWith(80, 24);
  },
);
it("stops after the final attempt", () => {
  const { session } = fixture();
  session.keepScrollback = true;
  session.reconnectAttempts = 8;
  session.attemptReconnection();
  expect(session.keepScrollback).toBe(false);
  expect(session.state.showDisconnected).toBe(true);
  expect(session.shouldNotReconnect).toBe(true);
});
