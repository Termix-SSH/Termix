import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LINE_SETTINGS } from "@/types/serial/settings";
import {
  pickPort,
  webSerialDevice,
  webSerialProblem,
} from "@/features/serial/web-serial";
import { fakeWebPort, stubWebSerial, unstubWebSerial } from "./web-serial-fake";

const line = { ...DEFAULT_LINE_SETTINGS, baudRate: 115200 };

const size = { cols: 80, rows: 24 };

function events() {
  return {
    onOpen: vi.fn(),
    onData: vi.fn(),
    onRecording: vi.fn(),
    onClose: vi.fn(),
    onWarning: vi.fn(),
  };
}

function text(calls: unknown[][]) {
  return calls
    .map(([bytes]) => new TextDecoder().decode(bytes as Uint8Array))
    .join("");
}

let serial: ReturnType<typeof stubWebSerial>;

beforeEach(() => {
  serial = stubWebSerial();
});
afterEach(() => {
  unstubWebSerial();
  vi.unstubAllGlobals();
});

async function opened(port = fakeWebPort()) {
  const ev = events();
  const device = webSerialDevice(port);
  const connection = device.open(line, ev, size);
  await vi.waitFor(() => expect(ev.onOpen).toHaveBeenCalled());
  return { port, ev, device, connection };
}

describe("what the browser can do", () => {
  it("has no problem with Web Serial there", () => {
    expect(webSerialProblem()).toBeNull();
  });

  it("names the missing HTTPS before it blames the browser", () => {
    unstubWebSerial();
    vi.stubGlobal("isSecureContext", false);
    expect(webSerialProblem()).toBe("insecure");
    vi.stubGlobal("isSecureContext", true);
    expect(webSerialProblem()).toBe("unsupported");
  });

  it("treats a closed picker as no choice and passes other errors on", async () => {
    const port = fakeWebPort();
    serial.requestPort.mockResolvedValueOnce(port);
    expect(await pickPort()).toBe(port);
    serial.requestPort.mockRejectedValueOnce(
      new DOMException("closed", "NotFoundError"),
    );
    expect(await pickPort()).toBeNull();
    serial.requestPort.mockRejectedValueOnce(
      new DOMException("blocked", "SecurityError"),
    );
    await expect(pickPort()).rejects.toThrow("blocked");
    unstubWebSerial();
    expect(await pickPort()).toBeNull();
  });
});

describe("a port in the browser", () => {
  it("opens with the line settings and carries data both ways", async () => {
    const { port, ev, connection } = await opened();
    expect(port.open).toHaveBeenCalledWith(line);
    port.push("login: ");
    await vi.waitFor(() => expect(text(ev.onData.mock.calls)).toBe("login: "));
    connection.write(new TextEncoder().encode("ad"));
    connection.write(new TextEncoder().encode("min"));
    await vi.waitFor(() => expect(port.written()).toBe("admin"));
  });

  it("keeps reading after noise on the line", async () => {
    const { port, ev } = await opened();
    port.noise();
    port.push("back");
    await vi.waitFor(() => expect(text(ev.onData.mock.calls)).toBe("back"));
    expect(ev.onClose).not.toHaveBeenCalled();
  });

  it("says when the device is unplugged, once", async () => {
    const { port, ev, connection } = await opened();
    port.unplug();
    await vi.waitFor(() =>
      expect(ev.onClose.mock.calls).toEqual([["unplugged"]]),
    );
    connection.write(new Uint8Array([1]));
    connection.sendBreak();
    connection.close();
    expect(port.written()).toBe("");
    expect(port.setSignals).not.toHaveBeenCalled();
    expect(ev.onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    [new DOMException("open", "InvalidStateError"), "inUse"],
    [new TypeError("bad"), "badSettings"],
    [new DOMException("busy", "NetworkError"), "openFailed"],
  ])("maps %s to %s", async (error, reason) => {
    const port = fakeWebPort();
    port.open.mockRejectedValue(error);
    const ev = events();
    webSerialDevice(port).open(line, ev, size);
    await vi.waitFor(() => expect(ev.onClose.mock.calls).toEqual([[reason]]));
    expect(ev.onOpen).not.toHaveBeenCalled();
  });

  it("closes the port, also in the middle of opening or a stuck write", async () => {
    const { port, ev, connection } = await opened();
    port.stallWrites();
    connection.write(new Uint8Array([1]));
    await new Promise((done) => setTimeout(done, 0));
    connection.close();
    await vi.waitFor(() => expect(port.isOpen()).toBe(false));
    expect(ev.onClose).not.toHaveBeenCalled();
    expect(ev.onWarning).not.toHaveBeenCalled();

    const early = fakeWebPort();
    const ev2 = events();
    const pending = webSerialDevice(early).open(line, ev2, size);
    pending.close();
    await new Promise((done) => setTimeout(done, 5));
    expect(early.isOpen()).toBe(false);
    expect(ev2.onOpen).not.toHaveBeenCalled();
  });

  it("holds a break and lets go, and says when it cannot", async () => {
    const { port, ev, connection } = await opened();
    connection.sendBreak();
    await vi.waitFor(() =>
      expect(port.setSignals.mock.calls).toEqual([
        [{ break: true }],
        [{ break: false }],
      ]),
    );
    port.setSignals.mockRejectedValue(new Error("no"));
    connection.sendBreak();
    await vi.waitFor(() =>
      expect(ev.onWarning).toHaveBeenCalledWith("breakFailed"),
    );
  });

  it("warns about a write the port did not take", async () => {
    const { port, ev, connection } = await opened();
    port.failWrites();
    connection.write(new Uint8Array([1]));
    await vi.waitFor(() =>
      expect(ev.onWarning).toHaveBeenCalledWith("writeFailed"),
    );
  });
});

describe("reconnecting in the browser", () => {
  async function reopen(first: Awaited<ReturnType<typeof opened>>) {
    first.port.unplug();
    await vi.waitFor(() => expect(first.ev.onClose).toHaveBeenCalled());
    const ev = events();
    first.device.open(line, ev, size);
    return ev;
  }

  it("uses the same port while the browser still knows it", async () => {
    const first = await opened();
    serial.getPorts.mockImplementation(async () => {
      first.port.replug();
      return [first.port];
    });
    const ev = await reopen(first);
    await vi.waitFor(() => expect(ev.onOpen).toHaveBeenCalled());
    expect(first.port.open).toHaveBeenCalledTimes(2);
    expect(serial.requestPort).not.toHaveBeenCalled();
  });

  it("finds the same adapter again after a replug", async () => {
    const first = await opened(fakeWebPort(0x0403, 0x6001));
    const other = fakeWebPort(0x1a86, 0x7523);
    const again = fakeWebPort(0x0403, 0x6001);
    serial.getPorts.mockResolvedValue([other, again]);
    const ev = await reopen(first);
    await vi.waitFor(() => expect(ev.onOpen).toHaveBeenCalled());
    expect(again.open).toHaveBeenCalled();
    expect(other.open).not.toHaveBeenCalled();
  });

  it("asks when it cannot tell, and says when nothing was chosen", async () => {
    const first = await opened(fakeWebPort(0x0403, 0x6001));
    serial.getPorts.mockResolvedValue([
      fakeWebPort(0x0403, 0x6001),
      fakeWebPort(0x0403, 0x6001),
    ]);
    serial.requestPort.mockRejectedValue(
      new DOMException("closed", "NotFoundError"),
    );
    const ev = await reopen(first);
    await vi.waitFor(() => expect(ev.onClose.mock.calls).toEqual([["noPort"]]));
    expect(serial.requestPort).toHaveBeenCalledTimes(1);
  });
});
