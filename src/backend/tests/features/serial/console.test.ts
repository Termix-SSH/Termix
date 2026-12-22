import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSocket } from "../ssh-terminal/socket-fakes.js";

type Done = (error?: Error | null) => void;

const fake = vi.hoisted(() => ({
  list: vi.fn(),
  created: vi.fn(),
  ports: [] as FakePort[],
  openError: null as Error | null,
  /** Holds open() back until the test lets it go. */
  hold: null as null | ((done: () => void) => void),
}));

class FakePort extends EventEmitter {
  static list = fake.list;
  isOpen = false;
  written: Buffer[] = [];
  signals: unknown[] = [];
  writeError: Error | null = null;
  setError: Error | null = null;
  readonly path: string;
  constructor(readonly options: Record<string, unknown>) {
    super();
    this.path = String(options.path);
    fake.created(options);
    fake.ports.push(this);
  }
  open(done: Done) {
    const finish = () => {
      if (!fake.openError) this.isOpen = true;
      done(fake.openError);
    };
    if (fake.hold) fake.hold(finish);
    else finish();
  }
  close() {
    this.isOpen = false;
    this.emit("close");
  }
  write(data: Buffer, done: Done) {
    this.written.push(data);
    done(this.writeError);
  }
  set(signals: unknown, done: Done) {
    this.signals.push(signals);
    done(this.setError);
  }
}

vi.mock("serialport", () => ({ SerialPort: FakePort }));

import {
  createSerialConsole,
  openErrorCode,
} from "../../../features/serial/console.js";
import { recording } from "../../fixtures/recording.js";

vi.mock("../../../features/session-recording/policy.js", async (original) =>
  (await import("../../fixtures/recording.js")).policyMock(await original()),
);
vi.mock("../../../features/session-recording/recorder.js", async () =>
  (await import("../../fixtures/recording.js")).recorderMock(),
);

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const CONNECT = { path: "/dev/ttyUSB0", baudRate: 115200 };

let consoles: ReturnType<typeof createSerialConsole>;

function open(userId: string | null = "u1") {
  const socket = new FakeSocket();
  consoles.handleConnection({ socket, userId } as never);
  const sent = () => socket.sent.map((text) => JSON.parse(text));
  return { socket, sent };
}

async function connected() {
  const session = open();
  session.socket.message("connect", CONNECT);
  await vi.waitFor(() =>
    expect(session.sent()).toContainEqual({ type: "connected" }),
  );
  return { ...session, port: fake.ports[0] };
}

beforeEach(() => {
  recording.reset();
  vi.stubEnv("ELECTRON_EMBEDDED", "true");
  consoles = createSerialConsole(log as never);
  fake.list
    .mockReset()
    .mockResolvedValue([
      { path: "/dev/ttyUSB0", manufacturer: "FTDI" },
      { path: "COM3", manufacturer: "x", friendlyName: "USB Serial (COM3)" },
      { path: "/dev/ttyS0" },
    ]);
  fake.created.mockReset();
  fake.ports.length = 0;
  fake.openError = null;
  fake.hold = null;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("who may use the serial console", () => {
  it.each([undefined, "", "false", "1"])(
    "a server (ELECTRON_EMBEDDED=%s) refuses and never looks at its ports",
    async (value) => {
      vi.stubEnv("ELECTRON_EMBEDDED", value);
      const { socket, sent } = open();
      expect(sent()).toEqual([{ type: "error", code: "desktopOnly" }]);
      expect(socket.closedWith).toBe(1008);
      socket.message("list");
      socket.message("connect", CONNECT);
      await new Promise((done) => setTimeout(done, 5));
      expect(fake.list).not.toHaveBeenCalled();
      expect(fake.created).not.toHaveBeenCalled();
    },
  );

  it("refuses a socket without a user", () => {
    const { socket, sent } = open(null);
    expect(socket.closedWith).toBe(1008);
    expect(sent()).toEqual([]);
    expect(socket.listenerCount("message")).toBe(0);
  });
});

describe("listing ports", () => {
  it("answers with paths and the best name the system has", async () => {
    const { socket, sent } = open();
    socket.message("list");
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toEqual({
      type: "ports",
      data: [
        { path: "/dev/ttyUSB0", name: "FTDI" },
        { path: "COM3", name: "USB Serial (COM3)" },
        { path: "/dev/ttyS0" },
      ],
    });
  });

  it("says when the list fails, without the system's error text", async () => {
    fake.list.mockRejectedValue(new Error("udevadm missing"));
    const { socket, sent } = open();
    socket.message("list");
    socket.message("connect", CONNECT);
    await vi.waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()).toEqual([
      { type: "error", code: "listFailed" },
      { type: "error", code: "listFailed" },
    ]);
  });
});

describe("opening a port", () => {
  it("opens a listed port with 8N1 unless told otherwise", async () => {
    await connected();
    expect(fake.created).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "/dev/ttyUSB0",
        baudRate: 115200,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
        autoOpen: false,
      }),
    );
  });

  it.each([
    "/etc/passwd",
    "/dev/ttyUSB0/../sda",
    "/dev/ttyUSB1",
    "",
    "\\\\.\\PhysicalDrive0",
  ])("never opens a path the list did not have: %s", async (path) => {
    const { socket, sent } = open();
    socket.message("connect", { ...CONNECT, path });
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()).toEqual([{ type: "error", code: "notFound" }]);
    expect(fake.created).not.toHaveBeenCalled();
  });

  it.each([
    [undefined],
    [null],
    [{ baudRate: 9600 }],
    [{ ...CONNECT, path: 3 }],
    [{ ...CONNECT, baudRate: 0 }],
    [{ ...CONNECT, baudRate: "fast" }],
    [{ ...CONNECT, dataBits: 9 }],
    [{ ...CONNECT, flowControl: "maybe" }],
  ])("refuses bad settings: %j", async (data) => {
    const { socket, sent } = open();
    socket.message("connect", data);
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()).toEqual([{ type: "error", code: "badSettings" }]);
    expect(fake.created).not.toHaveBeenCalled();
  });

  it("maps what the system says to a reason", async () => {
    fake.openError = new Error("Error: Permission denied, cannot open");
    const { socket, sent } = open();
    socket.message("connect", CONNECT);
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()).toEqual([{ type: "error", code: "noAccess" }]);

    expect(openErrorCode(new Error("Resource busy"))).toBe("inUse");
    expect(openErrorCode(new Error("Error: Cannot lock port"))).toBe("inUse");
    expect(openErrorCode(new Error("Opening COM3: Access denied"))).toBe(
      "inUse",
    );
    expect(openErrorCode(new Error("No such file or directory"))).toBe(
      "notFound",
    );
    expect(openErrorCode("odd")).toBe("openFailed");
  });

  it("reports a port that cannot even be set up", async () => {
    fake.created.mockImplementation(() => {
      throw new Error("bad options");
    });
    const { socket, sent } = open();
    socket.message("connect", CONNECT);
    await vi.waitFor(() =>
      expect(sent()).toEqual([{ type: "error", code: "openFailed" }]),
    );
  });

  it("closes the first port when the page connects to another", async () => {
    const { socket, sent, port } = await connected();
    socket.message("connect", { ...CONNECT, path: "/dev/ttyS0" });
    await vi.waitFor(() => expect(fake.ports[1]?.isOpen).toBe(true));
    expect(port.isOpen).toBe(false);
    expect(sent()).not.toContainEqual({ type: "disconnected" });
  });

  it("closes a port that opened after the page went away", async () => {
    let finish = () => {};
    fake.hold = (done) => (finish = done);
    const { socket, sent } = open();
    socket.message("connect", CONNECT);
    await vi.waitFor(() => expect(fake.ports).toHaveLength(1));
    socket.close();
    finish();
    expect(fake.ports[0].isOpen).toBe(false);
    expect(sent()).toEqual([]);
  });

  it("opens nothing when the page went away during the list", async () => {
    let answer = (_ports: unknown[]) => {};
    fake.list.mockReturnValue(new Promise((done) => (answer = done)));
    const { socket } = open();
    socket.message("connect", CONNECT);
    await vi.waitFor(() => expect(fake.list).toHaveBeenCalled());
    socket.close();
    answer([{ path: "/dev/ttyUSB0" }]);
    await new Promise((done) => setTimeout(done, 5));
    expect(fake.created).not.toHaveBeenCalled();
  });
});

describe("a running session", () => {
  it("carries every byte both ways", async () => {
    const { socket, sent, port } = await connected();
    const bytes = Buffer.from([0x00, 0x7f, 0x80, 0xff, 0xc3, 0xa9]);
    port.emit("data", bytes);
    expect(sent().at(-1)).toEqual({
      type: "data",
      data: bytes.toString("latin1"),
    });
    socket.message("input", bytes.toString("latin1"));
    expect(port.written).toEqual([bytes]);
  });

  it("says when a write or a break fails", async () => {
    const { socket, sent, port } = await connected();
    port.writeError = new Error("EIO");
    socket.message("input", "x");
    port.setError = new Error("EIO");
    socket.message("break");
    expect(sent().slice(-2)).toEqual([
      { type: "error", code: "writeFailed" },
      { type: "error", code: "breakFailed" },
    ]);
  });

  it("holds a break for a moment and lets go", async () => {
    const { socket, port } = await connected();
    vi.useFakeTimers();
    socket.message("break");
    expect(port.signals).toEqual([{ brk: true }]);
    vi.advanceTimersByTime(250);
    expect(port.signals).toEqual([{ brk: true }, { brk: false }]);
  });

  it("tells the page when the device is unplugged", async () => {
    const { socket, sent, port } = await connected();
    port.emit("error", new Error("EIO"));
    port.close();
    expect(sent().at(-1)).toEqual({ type: "disconnected" });
    socket.message("input", "x");
    socket.message("break");
    expect(port.written).toEqual([]);
    expect(port.signals).toEqual([]);
  });

  // The library stays open and silent then, seen on Linux.
  it.skipIf(process.platform === "win32")(
    "notices that the device file is gone",
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "serial-"));
      const device = path.join(dir, "ttyUSB0");
      fs.writeFileSync(device, "");
      try {
        fake.list.mockResolvedValue([{ path: device }]);
        const { socket, sent } = open();
        socket.message("connect", { path: device, baudRate: 9600 });
        await vi.waitFor(() =>
          expect(sent()).toContainEqual({ type: "connected" }),
        );
        await new Promise((done) => setTimeout(done, 1200));
        expect(fake.ports[0].isOpen).toBe(true);
        fs.rmSync(device);
        await vi.waitFor(
          () => expect(sent()).toContainEqual({ type: "disconnected" }),
          { timeout: 3000 },
        );
        expect(fake.ports[0].isOpen).toBe(false);
      } finally {
        fs.rmSync(dir, { recursive: true });
      }
    },
  );

  it("ignores input that is not a message it knows", async () => {
    const { socket, port } = await connected();
    socket.emit("message", "not json");
    socket.emit("message", '{"type":3}');
    socket.message("input", { nested: true });
    socket.message("input", "x".repeat(1024 * 1024 + 1));
    socket.message("format");
    expect(port.written).toEqual([]);
  });

  it("closes the port with the socket and when the feature stops", async () => {
    const first = await connected();
    first.socket.close();
    expect(first.port.isOpen).toBe(false);

    fake.ports.length = 0;
    const second = await connected();
    consoles.closeAll();
    expect(second.socket.closedWith).toBe(1001);
    expect(second.port.isOpen).toBe(false);
  });
});

describe("recording", () => {
  it("records the port", async () => {
    recording.policy = { on: true, required: false, typedKeys: true };
    const { socket, sent, port } = await connected();
    expect(sent()).toContainEqual({
      type: "recording",
      active: true,
      required: false,
    });
    const [made] = recording.made;
    expect(recording.asked).toEqual([[null]]);
    expect(made.subject).toMatchObject({
      hostId: null,
      userId: "u1",
      protocol: "serial",
      target: expect.stringContaining("ttyUSB0"),
    });
    const letter = Buffer.from("\u00e9");
    port.emit("data", letter.subarray(0, 1));
    port.emit("data", letter.subarray(1));
    socket.message("input", Buffer.from("\u00e9").toString("latin1"));
    socket.message("resize", { cols: 132, rows: 43 });
    socket.message("resize", { cols: 0 });
    expect(made.data).toContain('"o","\u00e9"');
    expect(made.data).toContain('"i","\u00e9"');
    expect(made.data).toContain('"r","132x43"');
    socket.close();
    await vi.waitFor(() => expect(made.end).not.toBeNull());
  });

  it("starts and stops by hand", async () => {
    const { socket, sent, port } = await connected();
    expect(recording.made).toEqual([]);
    const say = (on: boolean) =>
      socket.emit("message", JSON.stringify({ type: "set_recording", on }));
    say(true);
    await vi.waitFor(() => expect(sent().at(-1)?.active).toBe(true));
    port.emit("data", Buffer.from("x"));
    say(false);
    await vi.waitFor(() => expect(sent().at(-1)?.active).toBe(false));
    expect(recording.made[0].end).not.toBeNull();
  });

  it("opens no port that can't be recorded and has to be", async () => {
    recording.require();
    recording.startFails = "diskFull";
    const { socket, sent } = open();
    socket.message("connect", CONNECT);
    await vi.waitFor(() =>
      expect(sent().at(-1)).toMatchObject({ code: "RECORDING_REQUIRED" }),
    );
    expect(fake.ports.some((port) => port.isOpen)).toBe(false);
  });

  it("closes the port when a required recording breaks off", async () => {
    recording.require();
    const { sent, port } = await connected();
    recording.made[0].cut("diskFull");
    expect(sent().at(-1)).toMatchObject({ code: "RECORDING_REQUIRED" });
    expect(port.isOpen).toBe(false);
  });
});
