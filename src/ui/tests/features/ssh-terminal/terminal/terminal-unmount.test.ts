import { afterEach, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
afterEach(() => vi.useRealTimers());

it.each([1, 2, undefined])(
  "closes exactly once and cancels pending work for host %s",
  (id) => {
    vi.useFakeTimers();
    const { session, socket } = fixture({ id });
    for (const key of [
      "mfaTimer",
      "connectTimer",
      "reconnectTimer",
      "browserSignInTimer",
      "notifyTimer",
    ] as const)
      session[key] = setTimeout(() => {}, 10000);
    session.pingTimer = setInterval(() => {}, 5000);
    session.dispose();
    session.dispose();
    expect(socket.close).toHaveBeenCalledOnce();
    expect(
      session.stopped && session.shouldNotReconnect && session.disposed,
    ).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  },
);
