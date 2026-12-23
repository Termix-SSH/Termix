import { hostname } from "node:os";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalTerminalSocket } from "../../../features/ssh-terminal/local-terminal";
import { FakeSocket } from "./socket-fakes";
import { recording } from "../../fixtures/recording.js";

vi.mock("../../../features/session-recording/policy.js", async (original) =>
  (await import("../../fixtures/recording.js")).policyMock(await original()),
);
vi.mock("../../../features/session-recording/recorder.js", async () =>
  (await import("../../fixtures/recording.js")).recorderMock(),
);

function fakePty() {
  const data = new Set<(d: string) => void>();
  const exit = new Set<(c: number) => void>();
  return {
    pid: 1,
    shell: "/bin/bash",
    write: vi.fn(),
    resize: vi.fn(),
    kill: vi.fn(),
    onData: (h: (d: string) => void) => {
      data.add(h);
      return () => data.delete(h);
    },
    onExit: (h: (c: number) => void) => {
      exit.add(h);
      return () => exit.delete(h);
    },
    emitData: (d: string) => data.forEach((h) => h(d)),
    emitExit: (c: number) => exit.forEach((h) => h(c)),
  };
}

function setup(options: { available?: boolean; userId?: string } = {}) {
  const pty = fakePty();
  const spawn = vi.fn(async () => pty);
  const ctx = {
    log: { info: vi.fn() },
    desktop: {
      local: {
        available: () => options.available ?? true,
        pty: { spawn },
      },
    },
  } as never;
  const socket = new FakeSocket();
  const connection = {
    userId: options.userId ?? "u1",
    socket,
    request: { url: "/plugin-ws/ssh-terminal/local-terminal?cols=100&rows=30" },
  } as never;
  const handler = createLocalTerminalSocket(ctx);
  return { pty, spawn, socket, connection, handler };
}

beforeEach(() => recording.reset());

describe("local terminal socket", () => {
  it("refuses a socket without a user", async () => {
    const { handler, connection, socket, spawn } = setup({ userId: "" });
    await handler.handleConnection(connection);
    expect(spawn).not.toHaveBeenCalled();
    expect(socket.closedWith).toBe(1008);
  });

  it("refuses outside the desktop app", async () => {
    const { handler, connection, socket, spawn } = setup({ available: false });
    await handler.handleConnection(connection);
    expect(spawn).not.toHaveBeenCalled();
    expect(socket.closedWith).toBe(1008);
    expect(socket.messages()[0]).toMatchObject({ type: "error" });
  });

  it("starts a shell with the requested size and buffers until ready", async () => {
    const { handler, connection, socket, pty, spawn } = setup();
    await handler.handleConnection(connection);
    expect(spawn).toHaveBeenCalledWith({
      cols: 100,
      rows: 30,
      shell: undefined,
    });
    const [shells, started] = socket.messages();
    expect(started).toMatchObject({ type: "started" });
    // The page gets ids and names, never a path.
    expect(shells.type).toBe("shells");
    for (const shell of shells.shells as object[]) {
      expect(Object.keys(shell)).toEqual(["id", "name", "custom"]);
    }

    pty.emitData("early");
    expect(socket.messages().some((m) => m.type === "data")).toBe(false);
    socket.emit("message", Buffer.from(JSON.stringify({ type: "ready" })));
    expect(socket.messages().at(-1)).toEqual({ type: "data", data: "early" });
    pty.emitData("later");
    expect(socket.messages().at(-1)).toEqual({ type: "data", data: "later" });
  });

  it("sets the shell up out of sight when asked to", async () => {
    const { handler, connection, socket, pty, spawn } = setup();
    (connection as { request: { url: string } }).request.url =
      "/x?cols=80&rows=24&integration=auto";
    await handler.handleConnection(connection);
    expect(spawn.mock.calls[0]).toEqual([
      expect.objectContaining({
        powershellArgs: expect.arrayContaining(["-EncodedCommand"]),
      }),
    ]);
    socket.emit("message", Buffer.from(JSON.stringify({ type: "ready" })));
    pty.emitData("$ ");
    await vi.waitFor(() => expect(pty.write).toHaveBeenCalledTimes(1));
    const hook = String(pty.write.mock.calls[0]);
    const nonce = /633;tmx;([0-9a-f]+);/.exec(hook)![1];
    socket.emit(
      "message",
      Buffer.from(JSON.stringify({ type: "input", data: "ls\r" })),
    );
    expect(pty.write).toHaveBeenCalledTimes(1);
    pty.emitData(hook);
    pty.emitData(`\x1b]633;tmx;${nonce};5.2//;0\x07$ `);
    expect(pty.write).toHaveBeenLastCalledWith("ls\r");
    const data = socket.messages().filter((m) => m.type === "data");
    expect(data.map((m) => m.data)).toEqual(["$ ", "\r\x1b[J$ "]);
  });

  it("clamps the size and ignores oversized input", async () => {
    const { handler, connection, socket, pty, spawn } = setup();
    (connection as { request: { url: string } }).request.url =
      "/x?cols=9999&rows=0";
    await handler.handleConnection(connection);
    expect(spawn).toHaveBeenCalledWith({
      cols: 80,
      rows: 24,
      shell: undefined,
    });

    socket.emit(
      "message",
      Buffer.from(
        JSON.stringify({ type: "input", data: "x".repeat(64 * 1024 + 1) }),
      ),
    );
    expect(pty.write).not.toHaveBeenCalled();
    socket.emit(
      "message",
      Buffer.from(JSON.stringify({ type: "input", data: "ls\n" })),
    );
    expect(pty.write).toHaveBeenCalledWith("ls\n");
    socket.emit(
      "message",
      Buffer.from(JSON.stringify({ type: "resize", cols: 120, rows: 40 })),
    );
    expect(pty.resize).toHaveBeenCalledWith(120, 40);
  });

  it("kills the shell when the socket closes and closes the socket on exit", async () => {
    const first = setup();
    await first.handler.handleConnection(first.connection);
    first.socket.close();
    expect(first.pty.kill).toHaveBeenCalled();

    const second = setup();
    await second.handler.handleConnection(second.connection);
    second.pty.emitExit(3);
    expect(second.socket.messages().at(-1)).toEqual({
      type: "exit",
      exitCode: 3,
    });
    expect(second.socket.closedWith).toBe(1000);
  });

  it("reports a spawn failure", async () => {
    const { handler, connection, socket, spawn } = setup();
    spawn.mockRejectedValueOnce(new Error("no pty"));
    await handler.handleConnection(connection);
    expect(socket.messages().at(-1)).toEqual({
      type: "error",
      message: "no pty",
    });
    expect(socket.closedWith).toBe(1011);
  });

  it("closeAll closes open sockets", async () => {
    const { handler, connection, socket } = setup();
    await handler.handleConnection(connection);
    handler.closeAll();
    expect(socket.closedWith).toBe(1001);
  });
});

describe("recording a local terminal", () => {
  const say = (socket: FakeSocket, message: object) =>
    socket.emit("message", Buffer.from(JSON.stringify(message)));

  it("records it without a host", async () => {
    recording.policy = { on: true, required: false, typedKeys: true };
    const { handler, connection, socket, pty } = setup();
    await handler.handleConnection(connection);
    expect(socket.messages()).toContainEqual({
      type: "recording",
      active: true,
      required: false,
    });
    const [made] = recording.made;
    expect(recording.asked).toEqual([[null]]);
    expect(made.subject).toMatchObject({
      hostId: null,
      target: hostname(),
      userId: "u1",
      protocol: "local",
    });
    pty.emitData("early");
    say(socket, { type: "input", data: "ls\n" });
    say(socket, { type: "resize", cols: 120, rows: 40 });
    expect(made.data).toContain('"o","early"');
    expect(made.data).toContain('"i","ls\\n"');
    expect(made.data).toContain('"r","120x40"');
    socket.close();
    await vi.waitFor(() => expect(made.end).not.toBeNull());
  });

  it("can't be stopped by hand when it is required", async () => {
    recording.require();
    const { handler, connection, socket } = setup();
    await handler.handleConnection(connection);
    say(socket, { type: "set_recording", on: false });
    await vi.waitFor(() =>
      expect(
        socket.messages().filter((m) => m.type === "recording"),
      ).toHaveLength(2),
    );
    expect(socket.messages().at(-1)).toMatchObject({
      active: true,
      required: true,
    });
  });

  it.each([
    ["the recording can't start", () => (recording.startFails = "diskFull")],
    ["the settings can't be read", () => (recording.policyFails = true)],
  ])("starts no shell when %s", async (_why, fail) => {
    recording.require();
    fail();
    const { handler, connection, socket, spawn } = setup();
    await handler.handleConnection(connection);
    expect(spawn).not.toHaveBeenCalled();
    expect(socket.closedWith).toBe(1008);
    expect(socket.messages().at(-1)).toMatchObject({
      type: "error",
      code: "RECORDING_REQUIRED",
    });
  });
});
