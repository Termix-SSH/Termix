import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recording } from "../../fixtures/recording.js";
import { FakeSocket } from "../ssh-terminal/socket-fakes.js";

vi.mock("../../../features/session-recording/policy.js", async (original) =>
  (await import("../../fixtures/recording.js")).policyMock(await original()),
);
vi.mock("../../../features/session-recording/recorder.js", async () =>
  (await import("../../fixtures/recording.js")).recorderMock(),
);

const { createUploads } =
  await import("../../../features/session-recording/upload.js");

let uploads: ReturnType<typeof createUploads>;

beforeEach(() => {
  recording.reset();
  uploads = createUploads();
});
afterEach(() => vi.useRealTimers());

function connect(userId: string | null = "user-1") {
  const socket = new FakeSocket();
  uploads.handleConnection({ socket, userId } as never);
  return socket;
}
const send = (socket: FakeSocket, message: unknown) =>
  socket.emit(
    "message",
    Buffer.from(
      typeof message === "string" ? message : JSON.stringify(message),
    ),
  );
const received = (socket: FakeSocket) =>
  socket.sent.map((message) => JSON.parse(message));
const START = { type: "start", target: "USB serial", cols: 100, rows: 30 };

async function started(userId?: string) {
  const socket = connect(userId);
  send(socket, START);
  await vi.waitFor(() => expect(received(socket)).not.toEqual([]));
  return socket;
}

describe("a session the page uploads", () => {
  it("is recorded as serial, without a host, for the person of the socket", async () => {
    recording.policy.on = true;
    const socket = await started();
    expect(received(socket)).toEqual([
      { type: "recording", active: true, required: false },
    ]);
    send(socket, { type: "output", data: "boot ok" });
    send(socket, { type: "input", data: "typed" });
    send(socket, { type: "resize", cols: 5000, rows: "x" });
    send(socket, { type: "end" });
    await vi.waitFor(() =>
      expect(recording.made[0].end).toEqual({ terminatedByOwner: true }),
    );
    expect(recording.made[0].subject).toMatchObject({
      hostId: null,
      target: "USB serial",
      userId: "user-1",
      protocol: "serial",
    });
    expect(recording.made[0].data).toContain("boot ok");
    expect(recording.made[0].data).toContain("1000x24");
    expect(recording.made[0].data).not.toContain("typed");
  });

  it("is marked as cut short when the page goes away", async () => {
    recording.policy.on = true;
    const socket = await started();
    send(socket, { type: "output", data: "a" });
    socket.close(1006);
    await vi.waitFor(() =>
      expect(recording.made[0].end).toEqual({ cutShort: "lost" }),
    );
  });

  it("can be started by hand, and says so when it is off", async () => {
    const socket = await started();
    expect(received(socket)).toEqual([
      { type: "recording", active: false, required: false },
    ]);
    send(socket, { type: "record", on: true });
    await vi.waitFor(() => expect(recording.made).toHaveLength(1));
  });

  it("is refused when it is required and can't be written", async () => {
    recording.require();
    recording.startFails = "diskFull";
    const socket = await started();
    expect(received(socket)).toContainEqual({
      type: "error",
      code: "RECORDING_REQUIRED",
      message: expect.any(String),
    });
    expect(socket.closedWith).toBe(1008);
  });
});

describe("limits of an upload", () => {
  it("needs a signed in person", () => {
    expect(connect(null).closedWith).toBe(1008);
  });

  it("ignores what is no message, and anything before the start", async () => {
    recording.policy.on = true;
    const socket = connect();
    send(socket, "{");
    send(socket, "null");
    send(socket, { type: "output", data: "early" });
    send(socket, START);
    send(socket, START);
    await vi.waitFor(() => expect(recording.made).toHaveLength(1));
    send(socket, { type: "output", data: 5 });
    expect(recording.made[0].data).not.toContain("early");
    expect(socket.closedWith).toBeNull();
  });

  it("closes on a message that is too large", async () => {
    const socket = await started();
    send(socket, { type: "output", data: "x".repeat(300 * 1024) });
    expect(socket.closedWith).toBe(1009);
  });

  it("closes on more than any serial port could send", async () => {
    const socket = await started();
    const chunk = { type: "output", data: "x".repeat(200 * 1024) };
    for (let i = 0; i < 60 && socket.closedWith === null; i++) {
      send(socket, chunk);
    }
    expect(socket.closedWith).toBe(1009);
  });

  it("takes only so many at once from one person", () => {
    const sockets = Array.from({ length: 16 }, () => connect());
    expect(connect().closedWith).toBe(1013);
    expect(connect("user-2").closedWith).toBeNull();
    sockets[0].close();
    expect(connect().closedWith).toBeNull();
  });

  it("closes every one when the feature stops", () => {
    const socket = connect();
    uploads.closeAll();
    expect(socket.closedWith).toBe(1001);
  });
});
