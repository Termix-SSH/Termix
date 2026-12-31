import { afterEach, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
import { onOpen } from "../../../../features/ssh-terminal/terminal/session/connection";
import { PING_INTERVAL_MS } from "../../../../features/ssh-terminal/terminal/session/session-types";

vi.stubGlobal("WebSocket", { OPEN: 1 });
afterEach(() => vi.useRealTimers());

function sent(socket: { send: { mock: { calls: unknown[][] } } }) {
  return socket.send.mock.calls.map(
    ([raw]) => (JSON.parse(raw as string) as { type: string }).type,
  );
}

// Proxies like nginx close a socket that is quiet for 60 seconds.
it("pings well inside a proxy's idle limit and closes a dead socket", () => {
  vi.useFakeTimers();
  const { session, ws, socket, message } = fixture({ id: 1 });
  onOpen(session, ws, 80, 24, session.props.hostConfig);
  message("connected");
  expect(PING_INTERVAL_MS).toBeLessThan(60000);
  socket.send.mockClear();

  vi.advanceTimersByTime(PING_INTERVAL_MS);
  expect(sent(socket)).toContain("ping");
  message("pong");
  vi.advanceTimersByTime(PING_INTERVAL_MS);
  expect(socket.close).not.toHaveBeenCalled();

  vi.advanceTimersByTime(PING_INTERVAL_MS);
  expect(socket.close).toHaveBeenCalledOnce();
  session.dispose();
});
