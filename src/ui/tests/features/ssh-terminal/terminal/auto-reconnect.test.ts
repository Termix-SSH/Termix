import { afterEach, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
import { MAX_RECONNECT_ATTEMPTS } from "../../../../features/ssh-terminal/terminal/session/session-types";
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
  session.reconnectAttempts = MAX_RECONNECT_ATTEMPTS;
  session.attemptReconnection();
  expect(session.keepScrollback).toBe(false);
  expect(session.state.showDisconnected).toBe(true);
  expect(session.shouldNotReconnect).toBe(true);
});

it("keeps trying through five minutes without a network", async () => {
  vi.useFakeTimers();
  const { session } = fixture();
  session.sessionId = "live";
  let last = 0;
  const start = Date.now();
  vi.spyOn(session, "connectToHost").mockImplementation(async () => {
    last = Date.now() - start;
    setTimeout(() => session.attemptReconnection(), 0);
  });
  session.attemptReconnection();
  await vi.advanceTimersByTimeAsync(20 * 60_000);
  expect(last).toBeGreaterThan(5 * 60_000);
  expect(session.state.showDisconnected).toBe(true);
});

it("does not connect beside a planned retry, which would end the retries", () => {
  vi.useFakeTimers();
  const { session } = fixture();
  const connect = vi.spyOn(session, "connectToHost").mockResolvedValue();
  vi.spyOn(session, "fitTerminal").mockImplementation(() => {});
  session.props.isVisible = true;
  session.ws = null;
  // The socket's error event comes first, its close event right after.
  session.autoConnect();
  session.setError("closed");
  session.attemptReconnection();
  expect(session.state.connectionError).toBeNull();
  expect(session.state.isConnecting).toBe(true);
  vi.advanceTimersByTime(1000);
  expect(connect).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  expect(connect).toHaveBeenCalledTimes(1);
});

it.each([
  "SSH error: connect EHOSTUNREACH 10.0.0.2:22",
  "SSH error: Timed out while waiting for handshake",
  "SSH error: Could not resolve hostname or connect to server.",
])("retries again after a failed retry (%s)", (error) => {
  const { session, message } = fixture();
  const retry = vi
    .spyOn(session, "attemptReconnection")
    .mockImplementation(() => {});
  session.keepScrollback = true;
  message("error", { message: error });
  expect(retry).toHaveBeenCalled();
});

it("stops retrying when the login is refused", () => {
  const { session, message } = fixture();
  const retry = vi.spyOn(session, "attemptReconnection");
  session.keepScrollback = true;
  message("error", {
    message:
      "SSH error: Authentication failed. Please check your username and password/key.",
  });
  expect(retry).not.toHaveBeenCalled();
  expect(session.shouldNotReconnect).toBe(true);
});
