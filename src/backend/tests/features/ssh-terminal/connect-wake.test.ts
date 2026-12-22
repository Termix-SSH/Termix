import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  setWakeOnLan,
  type WakeStep,
} from "../../../features/wake-on-lan/waker.js";
import { wakeBeforeConnect } from "../../../features/ssh-terminal/connect-wake.js";

const ask = vi.fn<(...args: unknown[]) => Promise<WakeStep>>();

function attempt(over: Record<string, unknown> = {}) {
  const pendingConn = {};
  const c = { ws: { readyState: 1 }, sshConn: pendingConn };
  const a = {
    serverHostId: 5,
    port: 22,
    resolvedHostData: { port: 2222 },
    cloudflareTunnelEnabled: false,
    pendingConn,
    sendLog: vi.fn(),
    onConnectionTimeout: vi.fn(),
    connectionTimeout: setTimeout(() => {}, 100_000),
    ...over,
  };
  return { c, a, run: () => wakeBeforeConnect(c as never, a as never, 1) };
}
const logs = (a: { sendLog: ReturnType<typeof vi.fn> }) =>
  a.sendLog.mock.calls.map(([, level, , details]) => [level, details.waiting]);

beforeEach(() => {
  ask.mockReset();
  setWakeOnLan({ beforeConnect: ask } as never);
});
afterEach(() => setWakeOnLan(null));

describe("waking a host before its terminal opens", () => {
  it("waits until the host answers, then connects", async () => {
    ask
      .mockResolvedValueOnce({ waking: true, sent: true })
      .mockResolvedValueOnce({ waking: true })
      .mockResolvedValueOnce({ waking: false });
    const { a, run } = attempt();
    const before = a.connectionTimeout;
    expect(await run()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(ask).toHaveBeenCalledWith(5, { port: 2222, checkable: true });
    expect(logs(a)).toEqual([
      ["info", true],
      ["success", false],
    ]);
    // Waiting does not eat into the time the connection itself gets.
    expect(a.connectionTimeout).not.toBe(before);
    clearTimeout(a.connectionTimeout);
  });

  it("says nothing for a host that is up or does not ask for it", async () => {
    ask.mockResolvedValue({ waking: false });
    const { a, run } = attempt();
    expect(await run()).toBe(true);
    expect(a.sendLog).not.toHaveBeenCalled();

    setWakeOnLan(null);
    expect(await attempt().run()).toBe(true);
    expect(await attempt({ serverHostId: null }).run()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("goes on to connect when it can't be woken", async () => {
    ask
      .mockResolvedValueOnce({ waking: true, sent: true })
      .mockResolvedValueOnce({ waking: false, problem: "did not come up" });
    const { a, run } = attempt();
    expect(await run()).toBe(true);
    expect(a.sendLog).toHaveBeenLastCalledWith(
      "wake",
      "warning",
      "did not come up",
      { waiting: false },
    );
    clearTimeout(a.connectionTimeout);
  });

  it("does not wait for a port behind a tunnel or proxy", async () => {
    ask.mockResolvedValue({ waking: false, sent: true });
    const tunnel = attempt({ cloudflareTunnelEnabled: true });
    await tunnel.run();
    await attempt({ resolvedHostData: { useSocks5: true } }).run();
    expect(ask.mock.calls).toEqual([
      [5, { port: 2222, checkable: false }],
      [5, { port: 22, checkable: false }],
    ]);
    expect(logs(tunnel.a)).toEqual([["info", false]]);
  });

  it("stops when the tab closes meanwhile", async () => {
    const { c, run } = attempt();
    ask.mockImplementation(async () => {
      if (ask.mock.calls.length === 2) c.ws.readyState = 3;
      return { waking: true };
    });
    expect(await run()).toBe(false);
    expect(ask).toHaveBeenCalledTimes(2);
  });
});
