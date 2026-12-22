/**
 * #136: a session opened on one device and resumed on another must survive
 * the first device letting go (the app sends "disconnect" when it closes the
 * screen that was taken over).
 */

import { describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { createTerminalSocket } from "../../../features/ssh-terminal/terminal-socket.js";
import { TerminalSessionManager } from "../../../features/ssh-terminal/session-manager.js";
import { manifest } from "./helpers.js";
import { FakeSocket } from "./socket-fakes.js";
import { recordTerminal } from "../../../features/session-recording/terminal.js";

vi.mock("../../../features/session-recording/policy.js", async (original) =>
  (await import("../../fixtures/recording.js")).policyMock(await original()),
);
vi.mock("../../../features/session-recording/recorder.js", async () =>
  (await import("../../fixtures/recording.js")).recorderMock(),
);

const log = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  success: vi.fn(),
};

function setup() {
  const sessionManager = new TerminalSessionManager({
    log: log as never,
    getTimeoutMinutes: () => 30,
    record: recordTerminal,
  });
  const { ctx } = createMockCtx({
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
  });
  const terminal = createTerminalSocket({
    ctx,
    log: log as never,
    sessionManager,
    getTmux: async () => null,
    getSharing: async () => null,
    getGuests: async () => null,
  });
  return { terminal, sessionManager };
}

async function connect(
  terminal: ReturnType<typeof setup>["terminal"],
  ws: FakeSocket,
) {
  await terminal.handleConnection({
    socket: ws,
    request: { url: "/terminal", headers: {} },
    userId: "user-1",
    clientIp: "10.0.0.2",
    requestOrigin: "",
    isDataUnlocked: () => true,
  } as never);
}

describe("session resumed on another device (#136)", () => {
  it("keeps running when the first device sends disconnect after the takeover", async () => {
    const { terminal, sessionManager } = setup();
    const id = sessionManager.createSession("user-1", 7, "host", 80, 24);
    const session = sessionManager.getSession(id)!;
    const stream = { write: vi.fn(), end: vi.fn(), setWindow: vi.fn() };
    const conn = { end: vi.fn() };
    session.sshStream = stream as never;
    session.sshConn = conn as never;
    session.isConnected = true;

    const phone = new FakeSocket();
    await connect(terminal, phone);
    phone.message("attachSession", { sessionId: id, cols: 80, rows: 24 });
    await vi.waitFor(() =>
      expect(phone.messages().some((m) => m.type === "sessionAttached")).toBe(
        true,
      ),
    );

    const web = new FakeSocket();
    await connect(terminal, web);
    web.message("attachSession", { sessionId: id, cols: 120, rows: 40 });
    await vi.waitFor(() =>
      expect(phone.messages().some((m) => m.type === "sessionTakenOver")).toBe(
        true,
      ),
    );

    phone.message("input", "rm -rf /tmp/x\r");
    phone.message("disconnect");
    phone.close();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(sessionManager.getSession(id)).not.toBeNull();
    expect(conn.end).not.toHaveBeenCalled();
    expect(stream.write).not.toHaveBeenCalled();

    web.message("input", "ls\r");
    await vi.waitFor(() => expect(stream.write).toHaveBeenCalled());
    sessionManager.destroySession(id);
    terminal.closeAll();
  });
});
