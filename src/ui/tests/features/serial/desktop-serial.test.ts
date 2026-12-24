import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LINE_SETTINGS } from "@/types/serial/settings";

const mocks = vi.hoisted(() => ({ wsUrl: vi.fn() }));
vi.mock("@/lib/plugin-transport", () => ({ pluginWsUrl: mocks.wsUrl }));

import {
  desktopSerialDevice,
  listDesktopPorts,
} from "@/features/serial/desktop-serial";

class FakeWebSocket extends EventTarget {
  static OPEN = 1;
  static all: FakeWebSocket[] = [];
  readyState = 0;
  sent: Array<Record<string, unknown>> = [];
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    super();
    FakeWebSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  }
  up() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  receive(message: object) {
    this.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify(message) }),
    );
  }
}

async function socket(index = 0) {
  await vi.waitFor(() => expect(FakeWebSocket.all[index]).toBeTruthy());
  const ws = FakeWebSocket.all[index];
  ws.up();
  return ws;
}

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

beforeEach(() => {
  FakeWebSocket.all = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  mocks.wsUrl
    .mockReset()
    .mockResolvedValue({ url: "ws://localhost/x", protocols: ["p"] });
});
afterEach(() => vi.unstubAllGlobals());

describe("the ports of this computer", () => {
  it("asks the desktop app's own backend, never a linked server", async () => {
    const list = listDesktopPorts();
    const ws = await socket();
    expect(mocks.wsUrl).toHaveBeenCalledWith("serial", "/console", {
      origin: "local",
    });
    expect(ws.sent).toEqual([{ type: "list" }]);
    ws.receive({ type: "ports", data: [{ path: "COM3" }] });
    expect(await list).toEqual([{ path: "COM3" }]);
    expect(ws.readyState).toBe(3);
  });

  it("says why there is no list", async () => {
    const refused = listDesktopPorts();
    (await socket()).receive({ type: "error", code: "listFailed" });
    await expect(refused).rejects.toBe("listFailed");

    const dropped = listDesktopPorts();
    (await socket(1)).close();
    await expect(dropped).rejects.toBe("noBackend");

    mocks.wsUrl.mockResolvedValue(null);
    await expect(listDesktopPorts()).rejects.toBe("noBackend");
    mocks.wsUrl.mockRejectedValue(new Error("down"));
    await expect(listDesktopPorts()).rejects.toBe("noBackend");
  });
});

describe("a port through the desktop backend", () => {
  async function opened() {
    const ev = events();
    const connection = desktopSerialDevice("COM3").open(
      DEFAULT_LINE_SETTINGS,
      ev,
      size,
    );
    const ws = await socket();
    return { ev, connection, ws };
  }

  it("opens the path and carries every byte both ways", async () => {
    const { ev, connection, ws } = await opened();
    expect(ws.sent).toEqual([
      {
        type: "connect",
        data: { path: "COM3", ...DEFAULT_LINE_SETTINGS, ...size },
      },
    ]);
    connection.write(new Uint8Array([1]));
    expect(ws.sent).toHaveLength(1);

    ws.receive({ type: "connected" });
    expect(ev.onOpen).toHaveBeenCalledTimes(1);
    ws.receive({ type: "data", data: "\u0000\u00c3\u00a9\u00ff" });
    expect(ev.onData).toHaveBeenCalledWith(
      new Uint8Array([0, 0xc3, 0xa9, 0xff]),
    );
    connection.write(new Uint8Array([0xc3, 0xa9]));
    connection.sendBreak();
    expect(ws.sent.slice(1)).toEqual([
      { type: "input", data: "\u00c3\u00a9" },
      { type: "break" },
    ]);
  });

  it("tells the size, the recording and a refusal", async () => {
    const { ev, connection, ws } = await opened();
    connection.resize!(100, 30);
    ws.receive({ type: "recording", active: true, required: false });
    expect(ev.onRecording).toHaveBeenCalledWith({
      active: true,
      required: false,
    });
    ws.receive({ type: "connected" });
    connection.resize!(120, 40);
    connection.setRecording!(false);
    expect(ws.sent.slice(1)).toEqual([
      { type: "resize", data: { cols: 100, rows: 30 } },
      { type: "resize", data: { cols: 120, rows: 40 } },
      { type: "set_recording", on: false },
    ]);
    ws.receive({ type: "error", code: "RECORDING_REQUIRED", message: "no" });
    expect(ev.onClose.mock.calls).toEqual([["recordingRequired"]]);
  });

  it("ends once with the reason it was refused", async () => {
    const { ev, ws } = await opened();
    ws.receive({ type: "error", code: "inUse" });
    ws.receive({ type: "connected" });
    expect(ev.onClose.mock.calls).toEqual([["inUse"]]);
    expect(ev.onOpen).not.toHaveBeenCalled();
    expect(ws.readyState).toBe(3);
  });

  it("tells an unplugged device, a failed write and a dead backend apart", async () => {
    const { ev, ws } = await opened();
    ws.receive({ type: "connected" });
    ws.receive({ type: "error", code: "writeFailed" });
    expect(ev.onWarning).toHaveBeenCalledWith("writeFailed");
    expect(ev.onClose).not.toHaveBeenCalled();
    ws.receive({ type: "disconnected" });
    expect(ev.onClose.mock.calls).toEqual([["unplugged"]]);

    const next = events();
    desktopSerialDevice("COM3").open(DEFAULT_LINE_SETTINGS, next, size);
    (await socket(1)).close();
    expect(next.onClose.mock.calls).toEqual([["noBackend"]]);
  });

  it("says when there is no backend at all", async () => {
    mocks.wsUrl.mockResolvedValueOnce(null);
    const first = events();
    desktopSerialDevice("COM3").open(DEFAULT_LINE_SETTINGS, first, size);
    mocks.wsUrl.mockRejectedValueOnce(new Error("down"));
    const second = events();
    desktopSerialDevice("COM3").open(DEFAULT_LINE_SETTINGS, second, size);
    await vi.waitFor(() => {
      expect(first.onClose.mock.calls).toEqual([["noBackend"]]);
      expect(second.onClose.mock.calls).toEqual([["noBackend"]]);
    });
  });

  it("closes quietly, also before the socket exists", async () => {
    const { ev, connection, ws } = await opened();
    connection.close();
    connection.close();
    expect(ws.readyState).toBe(3);
    expect(ev.onClose).not.toHaveBeenCalled();

    const early = events();
    desktopSerialDevice("COM3")
      .open(DEFAULT_LINE_SETTINGS, early, size)
      .close();
    await vi.waitFor(() => expect(FakeWebSocket.all[1]?.readyState).toBe(3));
    expect(early.onClose).not.toHaveBeenCalled();
  });
});
