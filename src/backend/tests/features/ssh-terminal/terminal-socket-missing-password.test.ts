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

const host = {
  id: 9,
  syncId: "sync-host-1",
  ip: "10.0.0.1",
  port: 22,
  username: "root",
  userId: "user-1",
  authType: "password",
};

afterEach(() => {
  FakeSshClient.instances = [];
});

describe("terminal socket with no saved password", () => {
  it("asks for the password and never connects", async () => {
    const { ctx } = createMockCtx({
      pluginId: manifest.id,
      manifest,
      capabilities: manifest.capabilities,
      sshHosts: [host],
    });
    vi.spyOn(ctx.ssh, "prepare").mockResolvedValue({
      config: {},
      outcome: {
        status: "error",
        code: "missing-secret",
        message: "Password authentication requested but no password provided",
      },
    } as never);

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
      getSharing: async () => null,
      getGuests: async () => null,
    } as never);

    const ws = new FakeSocket();
    await terminal.handleConnection({
      socket: ws,
      request: { url: "/terminal", headers: {} },
      userId: "user-1",
      clientIp: "10.0.0.1",
      requestOrigin: "",
      isDataUnlocked: () => true,
    } as never);

    ws.message("connectToHost", {
      hostConfig: { ...host, password: "" },
      cols: 80,
      rows: 24,
    });

    await vi.waitFor(() =>
      expect(ws.messages()).toContainEqual({
        type: "auth_method_not_available",
        reason: "missing_secret",
        message: "Password authentication requested but no password provided",
      }),
    );
    expect(FakeSshClient.instances.some((client) => client.connectConfig)).toBe(
      false,
    );
    terminal.closeAll();
  });
});
