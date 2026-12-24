import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { createTerminalSocket } from "../../../features/ssh-terminal/terminal-socket.js";
import { manifest } from "./helpers.js";
import { FakeSocket, FakeSshClient } from "./socket-fakes.js";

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

const saved = {
  id: 1,
  ip: "10.0.0.1",
  port: 2222,
  username: "root",
  userId: "owner",
  authType: "password",
  password: "lent",
  loginLent: true,
  jumpHosts: [{ hostId: 5 }],
};

async function connect(hostConfig: Record<string, unknown>) {
  const mock = createMockCtx({
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    sshHosts: [saved],
  });
  const { ctx } = mock;
  const prepare = vi.spyOn(ctx.ssh, "prepare");
  const openTransport = vi.fn(async () => ({
    jumpClient: null,
    via: "direct",
  }));
  (ctx.ssh as { openTransport: unknown }).openTransport = openTransport;
  const getHost = vi.spyOn(ctx.settings, "getHost");
  const recordActivity = vi.spyOn(ctx.hosts, "recordActivity");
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
    sessionManager: {
      createSession: () => "session-1",
      onTakenOver: vi.fn(),
      getSession: () => null,
      destroySession: vi.fn(),
      setSSHState: vi.fn(),
      attachWs: vi.fn(),
      removeParticipant: vi.fn(),
      detachWs: vi.fn(),
      bufferInput: vi.fn(),
      bufferOutput: vi.fn(),
      broadcast: vi.fn(),
    } as never,
    getTmux: async () => null,
    admitViewer: async () => null,
  });
  const ws = new FakeSocket();
  await terminal.handleConnection({
    socket: ws,
    request: { url: "/terminal", headers: {} },
    userId: "user-1",
    clientIp: "10.0.0.1",
    requestOrigin: "",
    isDataUnlocked: () => true,
  } as never);
  ws.message("connectToHost", { hostConfig, cols: 80, rows: 24 });
  await vi.waitFor(() =>
    expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
  );
  return {
    ws,
    terminal,
    prepare,
    openTransport,
    getHost,
    recordActivity,
    target: prepare.mock.calls.at(-1)![0] as unknown as Record<string, unknown>,
  };
}

afterEach(() => {
  FakeSshClient.instances = [];
});

describe("GHSA-99c3-w4xg-q9hj an id the user cannot use", () => {
  it("connects like Quick Connect and touches nothing of that host", async () => {
    const { terminal, target, getHost, recordActivity } = await connect({
      id: 9,
      ip: "198.51.100.4",
      port: 22,
      username: "me",
      password: "mine",
    });
    expect(target.ip).toBe("198.51.100.4");
    expect(target.id || 0).toBe(0);
    FakeSshClient.instances.at(-1)!.emit("ready");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getHost.mock.calls.filter(([id]) => id === 9)).toEqual([]);
    expect(recordActivity).not.toHaveBeenCalled();
    terminal.closeAll();
  });
});
