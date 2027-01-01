import { MAX_RECONNECT_ATTEMPTS } from "../../../../features/ssh-terminal/terminal/session/session-types";
import { onTyped } from "../../../../features/ssh-terminal/terminal/session/typed-input";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  electron: false,
  origin: "local" as "local" | "remote",
  wsUrl: { url: "ws://core/terminal", protocols: ["p"] } as null | {
    url: string;
    protocols?: string[];
  },
  hydrate: vi.fn(async (hc: unknown) => ({ ...(hc as object), key: "k" })),
}));

vi.mock("@/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isElectron: () => mocks.electron,
}));
vi.mock("@/api/connection-origin", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveConnectionOrigin: async () => mocks.origin,
}));
vi.mock("@/api/plugin-transport", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  pluginWsUrl: async () => mocks.wsUrl,
}));
vi.mock("@/api/remote-server-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  hydrateLocalSharedHostAuth: mocks.hydrate,
}));

import { fixture } from "./session-fixture";
import * as connection from "../../../../features/ssh-terminal/terminal/session/connection";

type Listener = (event: unknown) => void;
class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static made: FakeSocket[] = [];
  readyState = 0;
  sent: Array<Record<string, unknown>> = [];
  listeners = new Map<string, Listener[]>();
  close = vi.fn(() => {
    this.readyState = 3;
  });
  constructor(
    public url: string,
    public protocols?: string[],
  ) {
    FakeSocket.made.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  addEventListener(type: string, fn: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  emit(type: string, event: unknown = {}) {
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
  open() {
    this.readyState = 1;
    this.emit("open");
  }
}

function setup(host = {}) {
  const f = fixture(host);
  const s = f.session;
  vi.spyOn(s.zmodem, "attach").mockImplementation(() => {});
  vi.spyOn(s, "fitTerminal").mockImplementation(() => {});
  vi.spyOn(s, "scheduleNotify").mockImplementation(() => {});
  vi.spyOn(s, "logTerminalActivity").mockImplementation(async () => {});
  return f;
}

async function connect(f: ReturnType<typeof setup>) {
  await connection.connectToHost(f.session, 80, 24);
  return FakeSocket.made.at(-1)!;
}

beforeEach(() => {
  FakeSocket.made = [];
  mocks.electron = false;
  mocks.origin = "local";
  mocks.wsUrl = { url: "ws://core/terminal", protocols: ["p"] };
  mocks.hydrate.mockClear();
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("autoConnect", () => {
  it("connects a visible idle tab", async () => {
    const f = setup();
    f.session.props = { ...f.session.props, isVisible: true };
    f.session.ws = null;
    const go = vi
      .spyOn(f.session, "connectToHost")
      .mockImplementation(async () => {});
    connection.autoConnect(f.session);
    expect(f.session.state.isConnecting).toBe(true);
    expect(go).toHaveBeenCalledWith(80, 24);
  });

  it("stays put when anything is pending", () => {
    const cases: Array<(f: ReturnType<typeof setup>) => void> = [
      (f) => (f.session.term = null),
      (f) => (f.session.stopped = true),
      (f) => f.session.set({ isConnected: true }),
      (f) => f.session.set({ isConnecting: true }),
      (f) => (f.session.isReconnecting = true),
      (f) => (f.session.reconnectTimer = setTimeout(() => {}, 1)),
      (f) => (f.session.shouldNotReconnect = true),
      () => {},
    ];
    for (const prepare of cases) {
      const f = setup();
      f.session.props = { ...f.session.props, isVisible: true };
      prepare(f);
      const go = vi.spyOn(f.session, "connectToHost");
      connection.autoConnect(f.session);
      expect(go).not.toHaveBeenCalled();
    }
    const hidden = setup();
    const go = vi.spyOn(hidden.session, "connectToHost");
    connection.autoConnect(hidden.session);
    expect(go).not.toHaveBeenCalled();
  });

  it("drops the connect when stopped before the frame", () => {
    const f = setup();
    f.session.props = { ...f.session.props, isVisible: true };
    f.session.ws = null;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      f.session.stopped = true;
      cb(0);
      return 1;
    });
    const go = vi.spyOn(f.session, "connectToHost");
    connection.autoConnect(f.session);
    expect(go).not.toHaveBeenCalled();
  });
});

describe("attemptReconnection", () => {
  it("backs off and connects again", () => {
    vi.useFakeTimers();
    const f = setup();
    const go = vi
      .spyOn(f.session, "connectToHost")
      .mockImplementation(async () => {});
    connection.attemptReconnection(f.session);
    expect(f.session.reconnectAttempts).toBe(1);
    expect(f.session.state.reconnectAttempt).toBe(1);
    connection.attemptReconnection(f.session);
    expect(f.session.reconnectAttempts).toBe(1);
    vi.advanceTimersByTime(2000);
    expect(go).toHaveBeenCalledWith(80, 24);
    expect(f.session.isReconnecting).toBe(false);
  });

  it("gives up after the last attempt", () => {
    const f = setup();
    f.session.reconnectAttempts = MAX_RECONNECT_ATTEMPTS;
    connection.attemptReconnection(f.session);
    expect(f.session.shouldNotReconnect).toBe(true);
    expect(f.session.state.showDisconnected).toBe(true);
  });

  it("drops the timer when the tab stopped in between", () => {
    vi.useFakeTimers();
    const f = setup();
    const go = vi.spyOn(f.session, "connectToHost");
    connection.attemptReconnection(f.session);
    f.session.stopped = true;
    vi.advanceTimersByTime(2000);
    expect(go).not.toHaveBeenCalled();

    const g = setup();
    connection.attemptReconnection(g.session);
    g.session.reconnectAttempts = 9;
    vi.advanceTimersByTime(2000);
    expect(g.session.isReconnecting).toBe(false);

    const h = setup();
    const goH = vi.spyOn(h.session, "connectToHost");
    connection.attemptReconnection(h.session);
    h.session.term = null;
    vi.advanceTimersByTime(2000);
    expect(goH).not.toHaveBeenCalled();
  });
});

describe("connectToHost", () => {
  it("asks for a username first when the host wants one", async () => {
    const f = setup({ username: "$ask" });
    await connection.connectToHost(f.session, 80, 24);
    expect(f.session.state.askingUsername).toBe(true);
    expect(FakeSocket.made).toHaveLength(0);
    const remember = vi.fn();
    const go = vi.spyOn(f.session, "connectToHost").mockResolvedValue();
    connection.submitUsername(f.session, "ada", remember);
    expect(remember).toHaveBeenCalledWith("ada");
    expect(go).toHaveBeenCalledWith(80, 24);
    f.session.term = null;
    connection.submitUsername(f.session, "bob", remember);
    expect(remember).toHaveBeenCalledTimes(1);
    expect(connection.recentUsernames(f.session)).toEqual(expect.any(Array));
  });

  it("opens a socket and sends the connect", async () => {
    const f = setup({ id: 4 });
    f.session.askedUsername = "ada";
    const old = f.socket;
    const ws = await connect(f);
    expect(old.close).toHaveBeenCalled();
    expect(ws.url).toBe("ws://core/terminal");
    expect(ws.protocols).toEqual(["p"]);
    expect(f.session.state.isConnecting).toBe(true);
    ws.open();
    expect(ws.sent[0]).toEqual({ type: "flow_control" });
    expect(ws.sent[1]).toMatchObject({
      type: "connectToHost",
      data: { cols: 80, rows: 24, hostConfig: { username: "ada" } },
    });
  });

  it("does nothing while connecting or disposed", async () => {
    const f = setup();
    f.session.connecting = true;
    await connection.connectToHost(f.session, 80, 24);
    f.session.connecting = false;
    f.session.disposed = true;
    await connection.connectToHost(f.session, 80, 24);
    expect(FakeSocket.made).toHaveLength(0);
  });

  it("needs a server to connect through", async () => {
    mocks.wsUrl = null;
    const f = setup();
    await connection.connectToHost(f.session, 80, 24);
    expect(f.session.state.connectionError).toBe("errors.remoteServerRequired");
    expect(f.session.connecting).toBe(false);
  });

  it("loads shared host auth on the desktop", async () => {
    mocks.electron = true;
    const f = setup();
    const ws = await connect(f);
    expect(mocks.hydrate).toHaveBeenCalled();
    ws.open();
    expect(ws.sent[1]).toMatchObject({ data: { hostConfig: { key: "k" } } });

    mocks.origin = "remote";
    const g = setup();
    await connect(g);
    expect(g.session.sessionOrigin).toBe("remote");
    expect(mocks.hydrate).toHaveBeenCalledTimes(1);
  });

  it("shows a shared auth failure", async () => {
    mocks.electron = true;
    mocks.hydrate.mockRejectedValueOnce(Error("no vault"));
    const f = setup();
    await connection.connectToHost(f.session, 80, 24);
    expect(f.session.state.connectionError).toBe("no vault");
    expect(FakeSocket.made).toHaveLength(0);
  });

  it("stops when the tab closed while resolving", async () => {
    const f = setup();
    mocks.wsUrl = { url: "ws://x" };
    const pending = connection.connectToHost(f.session, 80, 24);
    f.session.disposed = true;
    await pending;
    expect(FakeSocket.made).toHaveLength(0);
    expect(f.session.connecting).toBe(false);
  });

  it("opens nothing after a cancel, and reconnects later", async () => {
    const f = setup();
    const pending = connection.connectToHost(f.session, 80, 24);
    connection.disconnect(f.session);
    await pending;
    expect(FakeSocket.made).toHaveLength(0);
    expect(f.session.connecting).toBe(false);
    connection.reconnect(f.session);
    await vi.waitFor(() => expect(FakeSocket.made).toHaveLength(1));
  });

  it("opens one socket when a new try starts before the first is ready", async () => {
    const f = setup();
    const first = connection.connectToHost(f.session, 80, 24);
    connection.reconnect(f.session);
    await first;
    await vi.waitFor(() => expect(FakeSocket.made).toHaveLength(1));
    expect(f.session.connecting).toBe(true);
  });

  it("shows why it could not start and does not try over and over", async () => {
    mocks.electron = true;
    mocks.hydrate.mockRejectedValue(Error("no vault"));
    const f = setup();
    f.session.props = { ...f.session.props, isVisible: true };
    f.session.ws = null;
    connection.autoConnect(f.session);
    await vi.waitFor(() =>
      expect(f.session.state.connectionError).toBe("no vault"),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.hydrate).toHaveBeenCalledTimes(1);
    mocks.hydrate.mockImplementation(async (hc: unknown) => ({
      ...(hc as object),
      key: "k",
    }));
  });
});

describe("the socket", () => {
  it.each(["close", "error"])("closes the questions on %s", async (end) => {
    const f = setup();
    const ws = await connect(f);
    ws.open();
    const say = (message: object) =>
      ws.emit("message", { data: JSON.stringify(message) });
    say({ type: "totp_required", prompt: "Code" });
    say({ type: "opkssh_auth_required", kind: "browser" });
    say({ type: "tailscale_check_required", url: "https://x.test" });
    say({ type: "host_key_verification_required", data: {} });
    say({ type: "passphrase_required" });
    say({ type: "auth_method_not_available" });
    ws.emit(end, { code: 1006 });
    expect(f.session.state).toMatchObject({
      mfa: null,
      browserSignIn: null,
      browserCheck: null,
      hostKey: null,
      passphrase: false,
      authDialog: null,
    });
    expect(f.session.browserSignInTimer).toBeNull();
    expect(f.session.browserCheckTimer).toBeNull();
  });

  it("sends a big paste in parts the server takes", async () => {
    const f = setup();
    const ws = await connect(f);
    ws.open();
    const text = `${"\x1b".repeat(131071)}😀${"é".repeat(1_000_000)}`;
    const before = ws.sent.length;
    onTyped(f.session, ws as unknown as WebSocket, text);
    f.session.send({ type: "input", data: text });
    const parts = ws.sent.slice(before);
    expect(parts.length).toBeGreaterThan(4);
    for (const part of parts)
      expect(Buffer.byteLength(JSON.stringify(part))).toBeLessThan(1024 * 1024);
    expect(parts.map((part) => part.data).join("")).toBe(text + text);
    expect(
      parts.some((part) => /^\udc00|[\ud800-\udbff]$/.test(String(part.data))),
    ).toBe(false);
  });

  it("attaches a restored session", async () => {
    const f = setup({ instanceId: "i1" });
    f.session.pendingRestoredSessionId = "saved";
    const ws = await connect(f);
    ws.open();
    expect(ws.sent[1]).toMatchObject({
      type: "attachSession",
      data: { sessionId: "saved", tabInstanceId: "i1" },
    });
    expect(f.session.isAttachingSession).toBe(true);
  });

  it("passes messages, ignores stale sockets and reports errors", async () => {
    const f = setup();
    const ws = await connect(f);
    ws.open();
    ws.emit("message", { data: JSON.stringify({ type: "recording" }) });
    expect(f.session.state.recording?.active).toBe(true);
    ws.emit("message", { data: "not json" });
    expect(console.error).toHaveBeenCalled();
    ws.emit("error", {});
    expect(f.session.state.connectionError).toBe("terminal.websocketError");

    f.session.attemptId++;
    ws.emit("message", {
      data: JSON.stringify({ type: "recording", active: false }),
    });
    expect(f.session.state.recording?.active).toBe(true);
    ws.emit("open");
    ws.emit("error", {});
    ws.emit("close", { code: 1000 });
  });

  it("acks drawn output while open", async () => {
    const f = setup();
    const ws = await connect(f);
    ws.open();
    vi.spyOn(f.term, "write").mockImplementation(
      (_data: string | Uint8Array, cb?: () => void) => cb?.(),
    );
    ws.emit("message", {
      data: JSON.stringify({ type: "data", data: "x".repeat(70000) }),
    });
    expect(ws.sent.some((m) => m.type === "ack")).toBe(true);
  });

  it("times out a connect that never finishes", async () => {
    vi.useFakeTimers();
    const f = setup();
    const ws = await connect(f);
    ws.open();
    vi.advanceTimersByTime(35001);
    expect(f.session.state.connectionError).toBe("terminal.connectionTimeout");
    expect(f.session.shouldNotReconnect).toBe(true);

    const g = setup();
    g.session.reconnectAttempts = 1;
    g.session.isReconnecting = true;
    const gs = await connect(g);
    const retry = vi
      .spyOn(g.session, "attemptReconnection")
      .mockImplementation(() => {});
    gs.open();
    vi.advanceTimersByTime(35001);
    expect(retry).toHaveBeenCalled();

    const h = setup();
    const hs = await connect(h);
    hs.open();
    h.session.set({ isConnected: true });
    vi.advanceTimersByTime(35001);
    expect(h.session.state.connectionError).toBeNull();
  });

  it("pings and closes a dead socket", async () => {
    vi.useFakeTimers();
    const f = setup();
    const ws = await connect(f);
    ws.open();
    vi.advanceTimersByTime(30000);
    expect(ws.sent.at(-1)).toEqual({ type: "ping" });
    vi.advanceTimersByTime(30000);
    expect(ws.close).toHaveBeenCalled();
    vi.advanceTimersByTime(30000);
  });
});

describe("typing", () => {
  async function opened() {
    const f = setup();
    const ws = await connect(f);
    ws.open();
    return { f, ws };
  }

  it("sends keys and mirrors them", async () => {
    const { f, ws } = await opened();
    const mirror = vi.spyOn(f.session, "mirrorInput");
    onTyped(f.session, ws as never, "l");
    expect(ws.sent.at(-1)).toEqual({ type: "input", data: "l" });
    expect(mirror).toHaveBeenCalledWith("l");
    ws.readyState = 3;
    onTyped(f.session, ws as never, "s");
    expect(ws.sent.at(-1)).toEqual({ type: "input", data: "l" });
  });

  it("opens termix files in the editor", async () => {
    const { f, ws } = await opened();
    f.session.props = { ...f.session.props, onOpenFileInEditor: vi.fn() };
    const send = vi.spyOn(f.session, "send");
    for (const ch of "termix /etc/hosts") onTyped(f.session, ws as never, ch);
    onTyped(f.session, ws as never, "\r");
    expect(send).toHaveBeenCalledWith({
      type: "open_file_in_editor",
      path: "/etc/hosts",
    });
    onTyped(f.session, ws as never, "\r");
    expect(ws.sent.at(-1)).toEqual({ type: "input", data: "\r" });
  });

  it("starts a new shell on enter after the end", async () => {
    const { f, ws } = await opened();
    const again = vi
      .spyOn(f.session, "reconnectAfterEnd")
      .mockImplementation(() => {});
    f.session.sessionEnded = true;
    onTyped(f.session, ws as never, "x");
    onTyped(f.session, ws as never, "\r");
    expect(again).toHaveBeenCalledTimes(1);
  });
});

describe("onClose", () => {
  function closing(
    prepare: (s: ReturnType<typeof setup>["session"]) => void = () => {},
  ) {
    const f = setup();
    const retry = vi
      .spyOn(f.session, "attemptReconnection")
      .mockImplementation(() => {});
    const go = vi.spyOn(f.session, "connectToHost").mockResolvedValue();
    prepare(f.session);
    return { f, retry, go };
  }

  it("connects fresh after an expired session", () => {
    const { f, go } = closing((s) => (s.wasSessionExpired = true));
    connection.onClose(f.session, { code: 1000 } as CloseEvent);
    expect(go).toHaveBeenCalledWith(80, 24);
    const { f: g, go: goG } = closing((s) => {
      s.wasSessionExpired = true;
      s.term = null;
    });
    connection.onClose(g.session, { code: 1000 } as CloseEvent);
    expect(goG).toHaveBeenCalledWith(80, 24);
  });

  it("retries an abnormal close only after a connection", () => {
    const first = closing();
    connection.onClose(first.f.session, { code: 1006 } as CloseEvent);
    expect(first.retry).not.toHaveBeenCalled();
    expect(first.f.session.state.connectionError).toBe(
      "terminal.websocketAbnormalClose",
    );
    const later = closing((s) => (s.wasConnected = true));
    connection.onClose(later.f.session, { code: 1006 } as CloseEvent);
    expect(later.retry).toHaveBeenCalled();
  });

  it("keeps the reason the server gave before it closed", () => {
    const { f } = closing((s) => s.setError("needs a second factor"));
    connection.onClose(f.session, { code: 1005, wasClean: true } as CloseEvent);
    expect(f.session.state.connectionError).toBe("needs a second factor");
    expect(f.session.shouldNotReconnect).toBe(true);
  });

  it("stops on an auth failure and a rejected connect", () => {
    const auth = closing();
    connection.onClose(auth.f.session, {
      code: 1008,
      reason: "x",
    } as CloseEvent);
    expect(auth.f.session.state.connectionError).toBe(
      "terminal.sessionExpiredLogin",
    );
    const rejected = closing();
    connection.onClose(rejected.f.session, {
      code: 1005,
      wasClean: true,
    } as CloseEvent);
    expect(rejected.f.session.state.connectionError).toBe(
      "terminal.connectionRejected",
    );
  });

  it("reconnects after a drop, unless told not to", () => {
    const drop = closing((s) => (s.wasConnected = true));
    connection.onClose(drop.f.session, { code: 1001 } as CloseEvent);
    expect(drop.retry).toHaveBeenCalled();
    const stop = closing((s) => {
      s.wasConnected = true;
      s.shouldNotReconnect = true;
      s.mfaTimer = setTimeout(() => {}, 1000);
    });
    connection.onClose(stop.f.session, { code: 1001 } as CloseEvent);
    expect(stop.retry).not.toHaveBeenCalled();
    expect(stop.f.session.mfaTimer).toBeNull();
  });
});

describe("reconnect, end and disconnect", () => {
  it("reconnects from scratch", () => {
    const f = setup();
    const go = vi.spyOn(f.session, "connectToHost").mockResolvedValue();
    f.session.stopped = true;
    connection.reconnect(f.session);
    expect(f.session.stopped).toBe(false);
    expect(go).toHaveBeenCalledWith(80, 24);
    f.session.term = null;
    connection.reconnect(f.session);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("starts again after the shell ended", () => {
    const f = setup();
    const go = vi.spyOn(f.session, "connectToHost").mockResolvedValue();
    f.session.sessionEnded = true;
    connection.reconnectAfterEnd(f.session);
    expect(f.session.sessionEnded).toBe(false);
    expect(f.session.keepScrollback).toBe(true);
    expect(go).toHaveBeenCalled();
    f.session.term = null;
    connection.reconnectAfterEnd(f.session);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("closes the tab or keeps the output on exit", () => {
    const f = setup();
    f.session.connectedAt = 0;
    connection.endSession(f.session);
    expect(f.close).toHaveBeenCalled();
    const g = setup();
    g.session.connectedAt = Date.now();
    connection.endSession(g.session);
    expect(g.close).not.toHaveBeenCalled();
    expect(g.session.sessionEnded).toBe(true);
  });

  it("disconnects for good", () => {
    const f = setup();
    f.session.sessionId = "s1";
    connection.disconnect(f.session);
    expect(f.session.stopped).toBe(true);
    expect(f.session.sessionId).toBeNull();
    expect(f.socket.close).toHaveBeenCalled();
  });
});
