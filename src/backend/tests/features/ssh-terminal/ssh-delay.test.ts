import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import type { Client } from "ssh2";
import { measureSshDelay } from "../../../features/ssh-terminal/ssh-delay.js";
import { onPing } from "../../../features/ssh-terminal/socket-messages.js";
import type { TerminalConnection } from "../../../features/ssh-terminal/terminal-connection.js";

function fakeClient(answer: "now" | "never" | "throw" = "now") {
  const callbacks: ((failed: boolean) => void)[] = [];
  const client = {
    _callbacks: callbacks,
    _protocol: {
      ping: vi.fn(() => {
        if (answer === "throw") throw new Error("closed");
        if (answer === "now") queueMicrotask(() => callbacks.shift()?.(false));
      }),
    },
  };
  return { client: client as unknown as Client, callbacks };
}

afterEach(() => vi.useRealTimers());

describe("measureSshDelay", () => {
  it("times the keepalive round trip", async () => {
    let time = 1000;
    const { client } = fakeClient();
    const pending = measureSshDelay(client, 5000, () => time);
    time = 1012;
    expect(await pending).toBe(12);
  });

  it("is null without a client or when ssh2 changes", async () => {
    expect(await measureSshDelay(null)).toBeNull();
    expect(await measureSshDelay({} as Client)).toBeNull();
  });

  it("is null when the host does not answer in time", async () => {
    vi.useFakeTimers();
    const { client } = fakeClient("never");
    const pending = measureSshDelay(client, 100);
    vi.advanceTimersByTime(101);
    expect(await pending).toBeNull();
  });

  it("takes its callback back when the ping fails", async () => {
    const { client, callbacks } = fakeClient("throw");
    expect(await measureSshDelay(client)).toBeNull();
    expect(callbacks).toHaveLength(0);
  });
});

describe("onPing", () => {
  function connection(client: Client | null) {
    const sent: unknown[] = [];
    const c = {
      ws: {
        readyState: WebSocket.OPEN,
        send: (text: string) => sent.push(JSON.parse(text)),
      },
      sessionManager: { getSession: () => ({ sshConn: client }) },
      currentSessionId: "session-1",
      attempt: null,
    } as unknown as TerminalConnection;
    return { c, sent };
  }

  it("answers a plain ping at once", () => {
    const { c, sent } = connection(null);
    onPing(c, undefined);
    expect(sent).toEqual([{ type: "pong" }]);
  });

  it("answers a timed ping with the host delay", async () => {
    const { client } = fakeClient();
    const { c, sent } = connection(client);
    onPing(c, { id: 7 });
    onPing(c, { id: 8 });
    expect(sent).toEqual([{ type: "pong" }]);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ type: "pong", id: 7 });
    expect(typeof (sent[1] as { sshMs: unknown }).sshMs).toBe("number");
  });
});
