/**
 * What happens to a connect when the tab goes away, tries again or changes
 * while it is still under way.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { createTerminalSocket } from "../../../features/ssh-terminal/terminal-socket.js";
import type { TmuxSessionsV1 } from "../../../features/ssh-terminal/services.js";
import type { PluginContext } from "../../../plugins/sdk/backend.js";
import { manifest } from "./helpers.js";
import { FakeSocket, FakeSshClient, realSessions } from "./socket-fakes.js";

vi.mock("ssh2", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ssh2")>();
  const { FakeSshClient: Fake } = await import("./socket-fakes.js");
  return {
    ...actual,
    default: {
      ...(actual as unknown as { default: object }).default,
      Client: Fake,
    },
    Client: Fake,
  };
});

const HOST = {
  id: 7,
  ip: "10.0.0.7",
  port: 22,
  username: "root",
  userId: "user-1",
  authType: "none",
};

function deferred<T = void>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

let cleanup: Array<() => void> = [];
afterEach(() => {
  cleanup.forEach((fn) => fn());
  cleanup = [];
  FakeSshClient.instances = [];
  vi.useRealTimers();
});

async function setup(
  options: {
    host?: Record<string, unknown>;
    tmux?: TmuxSessionsV1;
    /** Runs before the saved host is handed out. */
    beforeHost?: () => Promise<void>;
  } = {},
) {
  const mock = createMockCtx({
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    sshHosts: [{ ...HOST, ...options.host }],
  });
  const resolveHost = mock.ctx.ssh.resolveHost.bind(mock.ctx.ssh);
  const prepare = mock.ctx.ssh.prepare.bind(mock.ctx.ssh);
  const own: Record<PropertyKey, unknown> = {
    resolveHost: async (...args: Parameters<typeof resolveHost>) => {
      await options.beforeHost?.();
      return resolveHost(...args);
    },
    prepare: async (...args: Parameters<typeof prepare>) => {
      const [{ authType, password }] = args;
      const prepared = await prepare(...args);
      if (authType !== "password") return prepared;
      if (password) prepared.config.password = password;
      else {
        prepared.outcome = {
          status: "error",
          code: "missing-secret",
          message: "No password saved",
        };
      }
      return prepared;
    },
    classifyKeyboardInteractive: () => ({ kind: "totp", promptIndex: 0 }),
  };
  const ssh = new Proxy(mock.ctx.ssh, {
    get: (target, key, receiver) =>
      own[key] ?? Reflect.get(target, key, receiver),
  });
  const ctx = new Proxy(mock.ctx, {
    get: (target, key, receiver) =>
      key === "ssh" ? ssh : Reflect.get(target, key, receiver),
  }) as PluginContext;
  if (options.tmux) await ctx.settings.setHost(HOST.id, "autoTmux", true);
  const sessions = realSessions();
  const log = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    success: vi.fn(),
  };
  const terminal = createTerminalSocket({
    ctx,
    log: log as never,
    sessionManager: sessions,
    getTmux: async () => options.tmux ?? null,
    admitViewer: async () => null,
  });
  cleanup.push(() => terminal.closeAll());
  const open = async () => {
    const ws = new FakeSocket();
    await terminal.handleConnection({
      socket: ws,
      request: { url: "/terminal", headers: {} },
      userId: "user-1",
      clientIp: "10.0.0.1",
      requestOrigin: "",
      isDataUnlocked: () => true,
    } as never);
    return ws;
  };
  return { open, sessions };
}

function connect(ws: FakeSocket, more: Record<string, unknown> = {}) {
  ws.message("connectToHost", {
    hostConfig: HOST,
    cols: 80,
    rows: 24,
    ...more,
  });
}

async function dialed(count = 1): Promise<FakeSshClient> {
  await vi.waitFor(() => {
    const started = FakeSshClient.instances.filter((c) => c.connectConfig);
    expect(started).toHaveLength(count);
  });
  return FakeSshClient.instances.filter((c) => c.connectConfig)[count - 1];
}

const types = (ws: FakeSocket) => ws.messages().map((m) => m.type);
const has = (ws: FakeSocket, type: string) =>
  vi.waitFor(() => expect(types(ws)).toContain(type));

describe("a tab closed while it connects", () => {
  it("does not dial the host once its lookup is done", async () => {
    const lookup = deferred();
    const { open } = await setup({ beforeHost: () => lookup.promise });
    const ws = await open();
    connect(ws);
    await settle();
    ws.close();
    lookup.resolve();
    await settle();
    expect(FakeSshClient.instances.some((c) => c.connectConfig)).toBe(false);
  });

  it("closes a login whose shell is not open yet", async () => {
    const { open, sessions } = await setup();
    const ws = await open();
    connect(ws);
    const client = await dialed();
    const shell = vi.spyOn(client, "shell").mockImplementation(() => {});
    client.emit("ready");
    await vi.waitFor(() => expect(shell).toHaveBeenCalled());
    ws.close();
    await settle();
    expect(client.closed).toBeGreaterThan(0);
    expect(sessions.getUserSessions("user-1")).toEqual([]);
  });
});

describe("connecting again on the same socket", () => {
  it("is not disturbed by late events of the first try", async () => {
    const { open } = await setup();
    const ws = await open();
    connect(ws);
    const first = await dialed();
    ws.message("disconnect");
    await settle();
    connect(ws);
    const second = await dialed(2);
    ws.sent = [];

    first.emit("error", new Error("read ECONNRESET"));
    first.emit("close");
    first.emit("ready");
    await settle();
    expect(ws.sent).toEqual([]);
    expect(second.closed).toBe(0);

    second.emit("ready");
    await has(ws, "connected");
  });

  it("works after a try that could not be prepared", async () => {
    const { open } = await setup({
      host: { authType: "password", password: undefined },
    });
    const ws = await open();
    const hostConfig = { ...HOST, authType: "password" };
    connect(ws, { hostConfig });
    await has(ws, "auth_method_not_available");
    connect(ws, { hostConfig: { ...hostConfig, password: "typed" } });
    const client = await dialed();
    expect(client.connectConfig?.password).toBe("typed");
    expect(ws.messages().some((m) => m.code === "DUPLICATE_CONNECTION")).toBe(
      false,
    );
  });

  it("keeps what the tab can do when the login is typed", async () => {
    const { open } = await setup();
    const ws = await open();
    connect(ws, { zmodem: true });
    await dialed();
    ws.message("reconnect_with_credentials", {
      hostConfig: HOST,
      password: " spaced ",
      cols: 80,
      rows: 24,
    });
    const client = await dialed(2);
    expect(client.connectConfig?.password).toBe(" spaced ");
    client.emit("ready");
    await has(ws, "connected");
    client.shells[0].emit("data", Buffer.from("**\x18B00000000000000\r\n"));
    await has(ws, "zdata");
  });
});

describe("while a host connects", () => {
  it("waits for a person longer than for the host", async () => {
    const { open } = await setup();
    const ws = await open();
    connect(ws);
    const client = await dialed();
    // Ours is the only timer. ssh2's own would cut a question short.
    expect(client.connectConfig?.readyTimeout).toBe(0);
    vi.useFakeTimers();
    client.emit(
      "keyboard-interactive",
      "",
      "",
      "",
      [{ prompt: "Verification code: ", echo: true }],
      vi.fn(),
    );
    await vi.advanceTimersByTimeAsync(170_000);
    expect(types(ws)).not.toContain("error");
    expect(client.closed).toBe(0);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(types(ws)).toContain("error");
    expect(client.closed).toBeGreaterThan(0);
  });

  it("opens the shell in the size the window has by then", async () => {
    const { open } = await setup();
    const ws = await open();
    connect(ws);
    const client = await dialed();
    const shell = vi.spyOn(client, "shell");
    ws.message("resize", { cols: 132, rows: 43 });
    client.emit("ready");
    await has(ws, "connected");
    expect(shell.mock.calls[0][0]).toMatchObject({ cols: 132, rows: 43 });
  });

  it("applies a size that changed while the shell opened", async () => {
    const { open } = await setup();
    const ws = await open();
    connect(ws);
    const client = await dialed();
    const start = client.shell.bind(client);
    let opened = () => {};
    vi.spyOn(client, "shell").mockImplementation((...args) => {
      opened = () => start(...args);
    });
    client.emit("ready");
    await settle();
    ws.message("resize", { cols: 132, rows: 43 });
    opened();
    await has(ws, "connected");
    expect(client.shells[0].windows).toEqual(["132x43"]);
  });
});

it("tells a reloaded tab about the tmux session made for the old one", async () => {
  const detected = deferred();
  const tmux = {
    detect: vi.fn(async () => {
      await detected.promise;
      return { available: true, sessions: [{ name: "main" }] as never };
    }),
    attachOrCreate: vi.fn(async () => {}),
    waitForSession: vi.fn(async (_c: unknown, name: string) => name),
  } satisfies TmuxSessionsV1;
  const { open } = await setup({ tmux });
  const ws = await open();
  connect(ws);
  (await dialed()).emit("ready");
  await has(ws, "connected");
  const sessionId = ws
    .messages()
    .find((m) => m.type === "sessionCreated")?.sessionId;
  ws.close();
  const reloaded = await open();
  reloaded.message("attachSession", { sessionId, cols: 80, rows: 24 });
  await has(reloaded, "sessionAttached");
  detected.resolve();
  await has(reloaded, "tmux_session_attached");
});
