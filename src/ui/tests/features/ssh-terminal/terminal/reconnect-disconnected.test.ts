import { afterEach, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
afterEach(() => vi.useRealTimers());

it("starts one manual reconnect and resets the lost session flags", () => {
  const { session } = fixture();
  session.wasDisconnectedBySSH = true;
  session.shouldNotReconnect = true;
  session.reconnectAttempts = 8;
  const connect = vi
    .spyOn(session, "connectToHost")
    .mockImplementation(async () => {
      session.connecting = true;
    });
  expect(session.handle.reconnectIfDisconnected()).toBe(true);
  expect(session.handle.reconnectIfDisconnected()).toBe(false);
  expect(connect).toHaveBeenCalledExactlyOnceWith(80, 24);
  expect(session.wasDisconnectedBySSH || session.shouldNotReconnect).toBe(
    false,
  );
  expect(session.reconnectAttempts).toBe(0);
});
it.each([
  "connected",
  "connecting",
  "isReconnecting",
  "stopped",
  "pending",
  "noTerm",
])("leaves a %s session alone", (state) => {
  const { session } = fixture();
  if (state === "connected") session.set({ isConnected: true });
  if (
    state === "connecting" ||
    state === "isReconnecting" ||
    state === "stopped"
  )
    session[state] = true;
  if (state === "noTerm") session.term = null;
  if (state === "pending") session.reconnectTimer = setTimeout(() => {}, 1);
  expect(session.handle.reconnectIfDisconnected()).toBe(false);
  session.dispose();
});
