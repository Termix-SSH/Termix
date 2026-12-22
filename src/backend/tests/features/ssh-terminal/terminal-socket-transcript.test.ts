/**
 * Pins what the terminal socket says and does over a whole session, so the
 * socket code can be moved around without changing behavior. Every message
 * the browser gets and every call that reaches ssh2 is kept in order.
 */

import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { createTerminalSocket } from "../../../features/ssh-terminal/terminal-socket.js";
import { TerminalSessionManager } from "../../../features/ssh-terminal/session-manager.js";
import type { TmuxSessionsV1 } from "../../../features/ssh-terminal/services.js";
import { manifest } from "./helpers.js";
import { FakeSocket, FakeSshClient } from "./socket-fakes.js";
import { recordTerminal } from "../../../features/session-recording/terminal.js";

import { recording } from "../../fixtures/recording.js";

vi.mock("../../../features/session-recording/policy.js", async (original) =>
  (await import("../../fixtures/recording.js")).policyMock(await original()),
);
vi.mock("../../../features/session-recording/recorder.js", async () =>
  (await import("../../fixtures/recording.js")).recorderMock(),
);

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

type Log = string[];

class FakeStream extends EventEmitter {
  stderr = new EventEmitter();
  constructor(
    private readonly log: Log,
    private readonly name: string,
  ) {
    super();
  }
  write(data: string | Buffer) {
    const text = Buffer.isBuffer(data) ? `buf:${data.toString("utf8")}` : data;
    this.log.push(`${this.name}.write ${JSON.stringify(text)}`);
    return true;
  }
  setWindow(rows: number, cols: number) {
    this.log.push(`${this.name}.setWindow ${rows}x${cols}`);
  }
  end() {
    this.log.push(`${this.name}.end`);
  }
  close() {
    this.log.push(`${this.name}.close`);
  }
  signal(name: string) {
    this.log.push(`${this.name}.signal ${name}`);
  }
}

/** Answers exec commands from a small table, like a host would. */
function equip(
  client: FakeSshClient,
  log: Log,
  answers: Record<string, string>,
) {
  const c = client as unknown as Record<string, unknown> & {
    shellStream?: FakeStream;
  };
  c.shell = (...args: unknown[]) => {
    const cb = args[args.length - 1] as (e: undefined, s: FakeStream) => void;
    const window = args[0] as { rows?: number; cols?: number; term?: string };
    log.push(`ssh.shell ${window?.cols}x${window?.rows} ${window?.term ?? ""}`);
    c.shellStream = new FakeStream(log, "shell");
    cb(undefined, c.shellStream);
  };
  c.exec = (command: string, ...rest: unknown[]) => {
    const cb = rest[rest.length - 1] as (e: undefined, s: FakeStream) => void;
    log.push(`ssh.exec ${command.split("\n")[0].slice(0, 80)}`);
    const stream = new FakeStream(log, "exec");
    cb(undefined, stream);
    const key = Object.keys(answers).find((k) => command.includes(k));
    setImmediate(() => {
      if (key) stream.emit("data", Buffer.from(answers[key]));
      stream.emit("close", 0);
    });
  };
  c.end = () => log.push("ssh.end");
  c.destroy = () => log.push("ssh.destroy");
  return c;
}

const quietLog = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  success: vi.fn(),
};

async function setup(options: { tmux?: TmuxSessionsV1 } = {}) {
  const sessionManager = new TerminalSessionManager({
    log: quietLog as never,
    getTimeoutMinutes: () => 30,
    record: recordTerminal,
  });
  const { ctx } = createMockCtx({
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    sshHosts: [HOST],
  });
  const terminal = createTerminalSocket({
    ctx,
    log: quietLog as never,
    sessionManager,
    getTmux: async () => options.tmux ?? null,
    getSharing: async () => null,
    getGuests: async () => null,
  });
  return { terminal, sessionManager, ctx };
}

async function open(terminal: Awaited<ReturnType<typeof setup>>["terminal"]) {
  const ws = new FakeSocket();
  await terminal.handleConnection({
    socket: ws,
    request: { url: "/terminal", headers: {} },
    userId: "user-1",
    clientIp: "10.0.0.2",
    requestOrigin: "",
    isDataUnlocked: () => true,
  } as never);
  return ws;
}

/** Messages as short lines, with ids and times made stable. */
function lines(ws: FakeSocket): string[] {
  return ws.messages().map((m) => {
    const { type, ...rest } = m;
    return `${String(type)} ${JSON.stringify(rest)}`
      .replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
        "<id>",
      )
      .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<iso>")
      .replace(/"(timestamp|createdAt|lastDetachedAt)":\d+/g, '"$1":<time>');
  });
}

const tick = () => new Promise((r) => setImmediate(r));

afterEach(() => {
  recording.reset();
  FakeSshClient.instances = [];
});

describe("terminal socket transcript", () => {
  it("connects, streams, resizes, reattaches and disconnects", async () => {
    const log: Log = [];
    const { terminal, sessionManager } = await setup();
    const ws = await open(terminal);

    ws.message("connectToHost", { hostConfig: HOST, cols: 80, rows: 24 });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    const client = equip(FakeSshClient.instances.at(-1)!, log, {
      pwd: "/root/projects\n",
      realpath: "/etc/hosts\n",
    });
    client.emit("ready");
    await vi.waitFor(() => expect(client.shellStream).toBeTruthy());
    await vi.waitFor(() =>
      expect(ws.messages().some((m) => m.type === "connected")).toBe(true),
    );
    const shell = client.shellStream!;

    shell.emit("data", Buffer.from("Welcome\r\nroot@box:~# "));
    shell.emit("data", Buffer.from([0xe2, 0x82]));
    shell.emit("data", Buffer.from([0xac, 0x21]));
    ws.message("input", "ls\r");
    ws.message("input", "\t");
    ws.message("input", "\x1b[A");
    ws.message("input", 42);
    ws.message("resize", { cols: 120, rows: 40 });
    ws.message("resize", { cols: 0, rows: -1 });
    ws.message("ping");
    ws.message("get_cwd");
    ws.message("open_file_in_editor", { path: "hosts" });
    ws.message("listSessions");
    ws.message("not_a_type");
    await vi.waitFor(() =>
      expect(
        ws.messages().filter((m) => m.type === "open_file_in_editor"),
      ).toHaveLength(1),
    );
    await tick();
    const sessionId = String(
      ws.messages().find((m) => m.type === "sessionCreated")?.sessionId,
    );

    ws.close(1001);
    await tick();
    shell.emit("data", Buffer.from("while away\r\n"));

    const second = await open(terminal);
    second.message("attachSession", { sessionId, cols: 100, rows: 30 });
    second.message("input", "pwd\r");
    second.message("attachSession", {
      sessionId: "missing",
      cols: 80,
      rows: 24,
    });
    await tick();
    second.message("disconnect");
    await tick();
    expect(sessionManager.getSession(sessionId)).toBeFalsy();

    const normalize = (s: string) =>
      s
        .replaceAll(sessionId, "<session>")
        .replace(/"(createdAt|lastDetachedAt)":\d+/g, '"$1":<time>');
    expect({
      first: lines(ws).map(normalize),
      second: lines(second).map(normalize),
      ssh: log.map(normalize),
      connect: Object.keys(client.connectConfig ?? {}).sort(),
    }).toMatchSnapshot();
    terminal.closeAll();
  });

  it("tells a reattached tab when the ssh connection drops", async () => {
    const log: Log = [];
    const { terminal } = await setup();
    const ws = await open(terminal);
    ws.message("connectToHost", { hostConfig: HOST, cols: 80, rows: 24 });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    const client = equip(FakeSshClient.instances.at(-1)!, log, {});
    client.emit("ready");
    await vi.waitFor(() =>
      expect(ws.messages().some((m) => m.type === "connected")).toBe(true),
    );
    const sessionId = String(
      ws.messages().find((m) => m.type === "sessionCreated")?.sessionId,
    );
    ws.close(1001);
    await tick();

    const second = await open(terminal);
    second.message("attachSession", { sessionId, cols: 80, rows: 24 });
    await vi.waitFor(() =>
      expect(second.messages().some((m) => m.type === "sessionAttached")).toBe(
        true,
      ),
    );
    client.emit("close");
    await tick();
    expect(second.messages().at(-1)).toEqual({
      type: "disconnected",
      message: "Connection closed",
    });
    terminal.closeAll();
  });

  it.each([
    ["No matching key exchange algorithm", /key exchange algorithm/],
    ["No matching cipher", /No compatible cipher/],
    ["No matching MAC", /MAC algorithm/],
    ["getaddrinfo ENOTFOUND box", /resolve hostname/],
    ["connect ECONNREFUSED 10.0.0.7:22", /Connection refused/],
    ["connect ENETUNREACH 10.0.0.7:22", /Check your network configuration/],
    ["connect ETIMEDOUT", /timed out/],
    ["write EPIPE", /Connection was reset/],
    ["Permission denied (publickey)", /Authentication failed/],
    ["something odd", /^SSH error: something odd$/],
  ])("explains the ssh error %s", async (raw, expected) => {
    const { terminal } = await setup();
    const ws = await open(terminal);
    ws.message("connectToHost", {
      hostConfig: { ...HOST, authType: "password", password: "pw" },
      cols: 80,
      rows: 24,
    });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    FakeSshClient.instances.at(-1)!.emit("error", new Error(raw));
    await vi.waitFor(() =>
      expect(ws.messages().some((m) => m.type === "error")).toBe(true),
    );
    const error = ws.messages().find((m) => m.type === "error");
    expect(String(error?.message)).toMatch(expected);
    terminal.closeAll();
  });

  it("asks for credentials when a no-auth host refuses every method", async () => {
    const { terminal } = await setup();
    const ws = await open(terminal);
    ws.message("connectToHost", { hostConfig: HOST, cols: 80, rows: 24 });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    FakeSshClient.instances
      .at(-1)!
      .emit("error", new Error("All configured authentication methods failed"));
    await vi.waitFor(() =>
      expect(
        ws.messages().some((m) => m.type === "auth_method_not_available"),
      ).toBe(true),
    );
    terminal.closeAll();
  });

  it("asks for a passphrase when the key needs one", async () => {
    const { terminal } = await setup();
    const ws = await open(terminal);
    ws.message("connectToHost", {
      hostConfig: { ...HOST, authType: "key", key: "k" },
      cols: 80,
      rows: 24,
    });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    FakeSshClient.instances
      .at(-1)!
      .emit(
        "error",
        new Error(
          "Cannot parse privateKey: Encrypted private OpenSSH key detected, but no passphrase given",
        ),
      );
    await vi.waitFor(() =>
      expect(ws.messages().some((m) => m.type === "passphrase_required")).toBe(
        true,
      ),
    );
    terminal.closeAll();
  });

  it("reuses the live session when the same tab connects again", async () => {
    const log: Log = [];
    const { terminal } = await setup();
    const host = { ...HOST, instanceId: "tab-1" };
    const ws = await open(terminal);
    ws.message("connectToHost", { hostConfig: host, cols: 80, rows: 24 });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    const first = equip(FakeSshClient.instances.at(-1)!, log, {});
    first.emit("ready");
    await vi.waitFor(() => expect(first.shellStream).toBeTruthy());
    await vi.waitFor(() =>
      expect(ws.messages().some((m) => m.type === "connected")).toBe(true),
    );
    first.shellStream!.emit("data", Buffer.from("kept output\r\n"));
    const sessionId = ws
      .messages()
      .find((m) => m.type === "sessionCreated")?.sessionId;

    const again = await open(terminal);
    again.message("connectToHost", { hostConfig: host, cols: 80, rows: 24 });
    await vi.waitFor(() => {
      expect(FakeSshClient.instances).toHaveLength(2);
      expect(FakeSshClient.instances[1].connectConfig).toBeTruthy();
    });
    const second = equip(FakeSshClient.instances.at(-1)!, log, {});
    second.emit("ready");
    await vi.waitFor(() =>
      expect(again.messages().some((m) => m.type === "connected")).toBe(true),
    );
    expect(again.messages().map((m) => m.type)).toEqual(
      expect.arrayContaining(["data", "sessionCreated", "sessionAttached"]),
    );
    expect(
      again.messages().find((m) => m.type === "sessionCreated")?.sessionId,
    ).toBe(sessionId);
    expect(
      again
        .messages()
        .filter((m) => m.type === "data")
        .map((m) => m.data)
        .join(""),
    ).toContain("kept output");
    expect(second.shellStream).toBeFalsy();
    terminal.closeAll();
  });

  it("drops the handshake when the tab closed before it finished", async () => {
    const log: Log = [];
    const { terminal } = await setup();
    const ws = await open(terminal);
    ws.message("connectToHost", { hostConfig: HOST, cols: 80, rows: 24 });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    const client = equip(FakeSshClient.instances.at(-1)!, log, {});
    const end = vi.spyOn(client, "end");
    ws.close(1001);
    await tick();
    client.emit("ready");
    await tick();
    expect(end).toHaveBeenCalled();
    expect(client.shellStream).toBeFalsy();
    terminal.closeAll();
  });

  it("reports the shell ending and an ssh error", async () => {
    const log: Log = [];
    const { terminal } = await setup();
    const ws = await open(terminal);
    ws.message("connectToHost", { hostConfig: HOST, cols: 80, rows: 24 });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    const client = equip(FakeSshClient.instances.at(-1)!, log, {});
    client.emit("ready");
    await vi.waitFor(() => expect(client.shellStream).toBeTruthy());
    await tick();
    client.shellStream!.emit("close");
    await tick();
    client.emit(
      "error",
      Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
    );
    client.emit("close");
    await tick();
    expect({ ws: lines(ws), ssh: log }).toMatchSnapshot();
    terminal.closeAll();
  });

  it("reports a failed login", async () => {
    const log: Log = [];
    const { terminal } = await setup();
    const ws = await open(terminal);
    ws.message("connectToHost", { hostConfig: HOST, cols: 80, rows: 24 });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    const client = equip(FakeSshClient.instances.at(-1)!, log, {});
    client.emit(
      "error",
      Object.assign(new Error("All configured authentication methods failed"), {
        level: "client-authentication",
      }),
    );
    await tick();
    client.emit("close");
    await tick();
    expect({ ws: lines(ws), ssh: log }).toMatchSnapshot();
    terminal.closeAll();
  });

  it("drives tmux attach, scroll, capture and detach", async () => {
    const log: Log = [];
    const tmux = {
      detect: vi.fn(async () => ({ available: true, sessions: [] })),
      attachOrCreate: vi.fn(async (_s: unknown, name?: string) => {
        log.push(`tmux.attachOrCreate ${name}`);
      }),
      waitForSession: vi.fn(async (_c: unknown, name: string) => name),
    } satisfies TmuxSessionsV1;
    const { terminal } = await setup({ tmux });
    const ws = await open(terminal);
    ws.message("connectToHost", { hostConfig: HOST, cols: 80, rows: 24 });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    const client = equip(FakeSshClient.instances.at(-1)!, log, {
      "sh -s": "line one\nline two\n",
    });
    client.emit("ready");
    await vi.waitFor(() =>
      expect(ws.messages().some((m) => m.type === "connected")).toBe(true),
    );
    await tick();
    ws.message("tmux_attach", { sessionName: "main", created: 123 });
    await vi.waitFor(() =>
      expect(
        ws.messages().some((m) => m.type === "tmux_session_attached"),
      ).toBe(true),
    );
    ws.message("tmux_scroll", { direction: "up", lines: 3 });
    ws.message("tmux_capture", { lines: 50 });
    await vi.waitFor(() =>
      expect(ws.messages().some((m) => m.type === "tmux_capture")).toBe(true),
    );
    ws.message("tmux_detach");
    await tick();
    expect({ ws: lines(ws), ssh: log }).toMatchSnapshot();
    terminal.closeAll();
  });

  it("handles bad messages and a retry with typed credentials", async () => {
    const log: Log = [];
    const tmux = {
      detect: vi.fn(async () => ({ available: true, sessions: [] })),
      attachOrCreate: vi.fn(
        async (_s: unknown, name?: string, create?: string) => {
          log.push(
            `tmux.attachOrCreate ${name} ${create?.replace(/-\w{4}$/, "-<rand>")}`,
          );
        },
      ),
      waitForSession: vi.fn(async (_c: unknown, name: string) => name),
    } satisfies TmuxSessionsV1;
    const { terminal } = await setup({ tmux });
    const ws = await open(terminal);
    ws.message("connectToHost", {});
    ws.message("reconnect_with_credentials", {});
    ws.message("totp_response", { code: "123456" });
    ws.message("password_response", { password: "x" });
    ws.message("tmux_attach", { sessionName: "" });
    ws.message("get_cwd");
    ws.message("open_file_in_editor", { path: "" });
    ws.message("tmux_capture", {});
    ws.emit("message", Buffer.from("not json"));
    await tick();
    ws.message("reconnect_with_credentials", {
      hostConfig: { ...HOST, authType: "password" },
      password: "typed-secret",
      cols: 90,
      rows: 20,
    });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    const client = equip(FakeSshClient.instances.at(-1)!, log, {});
    client.emit("ready");
    await vi.waitFor(() =>
      expect(ws.messages().some((m) => m.type === "connected")).toBe(true),
    );
    await tick();
    ws.message("tmux_attach", { sessionName: "" });
    await vi.waitFor(() =>
      expect(ws.messages().some((m) => m.type === "tmux_session_created")).toBe(
        true,
      ),
    );
    const out = lines(ws).map((l) =>
      l.replace(/termix-7-\w{4}/g, "termix-7-<rand>"),
    );
    expect({
      ws: out,
      ssh: log,
      connect: Object.keys(client.connectConfig ?? {}).sort(),
    }).toMatchSnapshot();
    terminal.closeAll();
  });

  it("pings the browser every 30 seconds so proxies keep the socket open", async () => {
    vi.useFakeTimers();
    try {
      const { terminal } = await setup();
      const ws = await open(terminal);
      const ping = vi.spyOn(ws, "ping");
      vi.advanceTimersByTime(30_000);
      expect(ping).toHaveBeenCalledTimes(1);
      ws.emit("pong");
      vi.advanceTimersByTime(30_000);
      expect(ping).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(30_000);
      expect(ws.closedWith).toBe(1006);
      terminal.closeAll();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens no shell when a required recording can't start", async () => {
    recording.require();
    recording.startFails = "diskFull";
    const { terminal } = await setup();
    const ws = await open(terminal);
    ws.message("connectToHost", { hostConfig: HOST, cols: 80, rows: 24 });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    const client = equip(FakeSshClient.instances.at(-1)!, [], {});
    client.emit("ready");
    await vi.waitFor(() =>
      expect(ws.messages()).toContainEqual(
        expect.objectContaining({ type: "error", code: "RECORDING_REQUIRED" }),
      ),
    );
    expect(client.shellStream).toBeFalsy();
    terminal.closeAll();
  });

  it("records the session and stops when asked", async () => {
    recording.policy.on = true;
    const { terminal } = await setup();
    const ws = await open(terminal);
    ws.message("connectToHost", { hostConfig: HOST, cols: 80, rows: 24 });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    const client = equip(FakeSshClient.instances.at(-1)!, [], {});
    client.emit("ready");
    await vi.waitFor(() => expect(client.shellStream).toBeTruthy());
    client.shellStream!.emit("data", Buffer.from("hello"));
    const [made] = recording.made;
    expect(made.subject).toMatchObject({ userId: "user-1", protocol: "ssh" });
    expect(made.data).toContain("hello");
    ws.message("set_recording", { on: false });
    await vi.waitFor(() =>
      expect(
        ws
          .messages()
          .filter((m) => m.type === "recording")
          .at(-1),
      ).toEqual({ type: "recording", active: false, required: false }),
    );
    expect(made.end).not.toBeNull();
    terminal.closeAll();
  });
});
