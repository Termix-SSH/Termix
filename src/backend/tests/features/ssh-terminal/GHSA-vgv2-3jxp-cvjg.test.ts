import { describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { createTerminalSocket } from "../../../features/ssh-terminal/terminal-socket.js";
import { manifest } from "./helpers.js";
import { FakeSocket } from "./socket-fakes.js";

const host = {
  id: 7,
  ip: "10.0.0.7",
  port: 22,
  username: "admin",
  userId: "user-1",
  authType: "password",
  password: "login-secret",
  loginLent: true,
};

async function attach(outputTail: string) {
  const { ctx } = createMockCtx({
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    sshHosts: [host],
  });
  const stream = { write: vi.fn(), setWindow: vi.fn() };
  const session = {
    id: "session-1",
    userId: "user-1",
    hostId: host.id,
    cols: 80,
    rows: 24,
    outputTail,
    sshStream: stream,
    sshConn: null,
  };
  const terminal = createTerminalSocket({
    ctx,
    log: {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      success: vi.fn(),
    } as never,
    sessionManager: {
      attachWs: () => session,
      onTakenOver: vi.fn(),
      getSession: () => session,
      getBuffer: () => "",
      resizeSession: vi.fn(),
      getParticipantForWs: () => null,
      destroySession: vi.fn(),
      detachWs: vi.fn(),
      removeParticipant: vi.fn(),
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
  ws.message("attachSession", { sessionId: "session-1", cols: 80, rows: 24 });
  await vi.waitFor(() =>
    expect(ws.sent.some((m) => m.includes("sessionAttached"))).toBe(true),
  );

  const fill = async (kind: string) => {
    ws.message("fill_password", { kind });
    await vi.waitFor(() =>
      expect(ws.sent.some((m) => m.includes("fill_password_result"))).toBe(
        true,
      ),
    );
    const result = ws.sent.find((m) => m.includes("fill_password_result"))!;
    ws.sent = [];
    return JSON.parse(result).ok as boolean;
  };
  return { fill, stream, close: () => terminal.closeAll() };
}

describe("GHSA-vgv2-3jxp-cvjg a lent login is never typed", () => {
  it.each(["login", "sudo"])("sends nothing for %s", async (kind) => {
    const t = await attach("Password: ");
    expect(await t.fill(kind)).toBe(false);
    expect(t.stream.write).not.toHaveBeenCalled();
    t.close();
  });
});
