import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { createTerminalSocket } from "../../../features/ssh-terminal/terminal-socket.js";
import { TerminalSessionManager } from "../../../features/ssh-terminal/session-manager.js";
import { PROBE_COMMAND } from "../../../features/ssh-terminal/shell-hooks.js";
import { recordTerminal } from "../../../features/session-recording/terminal.js";
import { recording } from "../../fixtures/recording.js";
import { manifest } from "./helpers.js";
import { FakeSocket, FakeSshClient } from "./socket-fakes.js";

vi.mock("../../../features/session-recording/policy.js", async (original) =>
  (await import("../../fixtures/recording.js")).policyMock(await original()),
);
vi.mock("../../../features/session-recording/recorder.js", async () =>
  (await import("../../fixtures/recording.js")).recorderMock(),
);
vi.mock("ssh2", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ssh2")>();
  const { FakeSshClient: Client } = await import("./socket-fakes.js");
  return {
    ...actual,
    default: { ...(actual as { default?: object }).default, Client },
    Client,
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
const log = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  success: vi.fn(),
};

class Stream extends EventEmitter {
  stderr = new EventEmitter();
  written: string[] = [];
  write(data: string | Buffer) {
    this.written.push(String(data));
    return true;
  }
  setWindow() {}
  signal() {}
  end() {}
  close() {}
}

let closeAll = () => {};

async function connect(
  settings: Record<string, unknown>,
  probe: string,
): Promise<{
  ws: FakeSocket;
  shell: Stream;
  execs: Array<{ command: string; pty: boolean }>;
  shellCalls: () => number;
}> {
  const { ctx } = createMockCtx({
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    sshHosts: [HOST],
  });
  for (const [key, value] of Object.entries(settings)) {
    await ctx.settings.setHost(HOST.id, key, value);
  }
  const terminal = createTerminalSocket({
    ctx,
    log: log as never,
    sessionManager: new TerminalSessionManager({
      log: log as never,
      getTimeoutMinutes: () => 30,
      record: recordTerminal,
    }),
    getTmux: async () => null,
    admitViewer: async () => null,
  });
  closeAll = () => terminal.closeAll();
  const ws = new FakeSocket();
  await terminal.handleConnection({
    socket: ws,
    request: { url: "/terminal", headers: {} },
    userId: "user-1",
    clientIp: "10.0.0.2",
    requestOrigin: "",
    isDataUnlocked: () => true,
  } as never);
  ws.message("connectToHost", {
    hostConfig: HOST,
    cols: 80,
    rows: 24,
    initialPath: "/srv",
  });
  await vi.waitFor(() =>
    expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
  );
  const client = FakeSshClient.instances.at(-1)! as unknown as Record<
    string,
    unknown
  > &
    EventEmitter;
  const execs: Array<{ command: string; pty: boolean }> = [];
  let shell: Stream | null = null;
  let shells = 0;
  type Opened = (error: undefined, stream: Stream) => void;
  client.shell = (...args: unknown[]) => {
    shells++;
    shell = new Stream();
    (args.at(-1) as Opened)(undefined, shell);
  };
  client.exec = (command: string, ...args: unknown[]) => {
    const pty = !!(args[0] as { pty?: unknown }).pty;
    execs.push({ command, pty });
    const stream = new Stream();
    if (pty) shell = stream;
    (args.at(-1) as Opened)(undefined, stream);
    if (pty) return;
    setImmediate(() => {
      if (command === PROBE_COMMAND) stream.emit("data", Buffer.from(probe));
      stream.emit("close", 0);
    });
  };
  client.emit("ready");
  await vi.waitFor(() => expect(shell).toBeTruthy());
  await vi.waitFor(() =>
    expect(ws.messages().some((m) => m.type === "connected")).toBe(true),
  );
  return { ws, shell: shell!, execs, shellCalls: () => shells };
}

const shown = (ws: FakeSocket) =>
  ws
    .messages()
    .filter((m) => m.type === "data")
    .map((m) => m.data)
    .join("");

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  closeAll();
  recording.reset();
  FakeSshClient.instances = [];
});

describe("shell integration on connect", () => {
  it("asks and types nothing while a host has it off", async () => {
    const { execs, shell, ws } = await connect({}, "tmxsh/5.2////");
    shell.emit("data", Buffer.from("box$ "));
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(execs.map((e) => e.command)).not.toContain(PROBE_COMMAND);
    expect(shell.written).toEqual(["cd '/srv'\r"]);
    expect(shown(ws)).toBe("box$ ");
  });

  it("sets the shell up out of sight, before the folder and typed keys", async () => {
    const { shell, ws } = await connect(
      { shellIntegration: "auto" },
      "tmxsh/5.2////",
    );
    shell.emit("data", Buffer.from("box$ "));
    ws.message("input", "ls\r");
    await vi.waitFor(() => expect(shell.written).toHaveLength(1));
    const hook = shell.written[0];
    expect(hook).toMatch(/^ test -n "\$BASH_VERSION"/);
    const nonce = /633;tmx;([0-9a-f]+);/.exec(hook)![1];
    shell.emit("data", Buffer.from(`${hook}\n`));
    shell.emit(
      "data",
      Buffer.from(`\x1b]633;tmx;${nonce};5.2//;0\x07\x1b]133;A\x07box$ `),
    );
    await vi.waitFor(() => expect(shell.written).toHaveLength(3));
    expect(shell.written.slice(1).sort()).toEqual(["cd '/srv'\r", "ls\r"]);
    expect(shown(ws)).toBe("box$ \r\x1b[J\x1b]133;A\x07box$ ");
    ws.message("input", "id\r");
    await vi.waitFor(() => expect(shell.written.at(-1)).toBe("id\r"));
    expect(log.info).toHaveBeenCalledWith(
      "Shell integration: ready",
      expect.objectContaining({ hostId: 7, shell: "bash" }),
    );
  });

  it("opens a plain shell where the login shell is not known", async () => {
    const { shell, execs, shellCalls } = await connect(
      { shellIntegration: "auto" },
      "% Invalid input detected",
    );
    expect(execs[0]).toEqual({ command: PROBE_COMMAND, pty: false });
    expect(shellCalls()).toBe(1);
    shell.emit("data", Buffer.from("router# "));
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(shell.written).toEqual(["cd '/srv'\r"]);
  });

  it("starts PowerShell with the hook and types nothing", async () => {
    const { shell, execs, shellCalls } = await connect(
      { shellIntegration: "auto" },
      "tmxsh////Desktop/",
    );
    expect(shellCalls()).toBe(0);
    expect(execs.at(-1)!.pty).toBe(true);
    expect(execs.at(-1)!.command).toMatch(
      /^powershell -NoLogo -NoExit -EncodedCommand [A-Za-z0-9+/=]+$/,
    );
    expect(shell.written.join("")).not.toContain("__tmx");
  });

  it("leaves a shell alone that goes into tmux", async () => {
    const { execs } = await connect(
      { shellIntegration: "auto", autoTmux: true },
      "tmxsh/5.2////",
    );
    expect(execs.map((e) => e.command)).not.toContain(PROBE_COMMAND);
  });
});
