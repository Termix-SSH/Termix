import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LINE_SETTINGS } from "@/types/serial/settings";
import type { SerialDeviceEvents } from "@/features/serial/device";
import {
  createSerialLink,
  echoOf,
  withLineEnding,
} from "@/features/serial/serial-link";
import type { TypingSettings } from "@/features/serial/settings";

let device: SerialDeviceEvents;
let typing: TypingSettings;
const port = {
  write: vi.fn(),
  sendBreak: vi.fn(),
  resize: vi.fn(),
  close: vi.fn(),
};
const onWarning = vi.fn();

function link(name = "COM3") {
  return createSerialLink({
    device: {
      name,
      open: (_line, events) => {
        device = events;
        return port;
      },
    },
    line: DEFAULT_LINE_SETTINGS,
    typing: () => typing,
    t: (key) => key,
    onWarning,
  });
}

function open(target = link()) {
  const events = {
    onOpen: vi.fn(),
    onData: vi.fn(),
    onRecording: vi.fn(),
    onClose: vi.fn(),
  };
  return { events, line: target.open(events, { cols: 80, rows: 24 }), target };
}

const sent = () =>
  port.write.mock.calls.map(([bytes]) => new TextDecoder().decode(bytes));

beforeEach(() => {
  vi.clearAllMocks();
  typing = { lineEnding: "cr", localEcho: false };
});

describe("typed text", () => {
  it("ends lines the way the device wants them", () => {
    expect(withLineEnding("a\rb\r\n", "cr")).toBe("a\rb\r");
    expect(withLineEnding("a\rb\r\n", "lf")).toBe("a\nb\n");
    expect(withLineEnding("a\rb\r\n", "crlf")).toBe("a\r\nb\r\n");
    expect(withLineEnding("no end", "crlf")).toBe("no end");
  });

  it("echoes what can be drawn and nothing else", () => {
    expect(echoOf("show ver\r")).toBe("show ver\r\n");
    expect(echoOf("\x7f")).toBe("\b \b");
    expect(echoOf("\x1b[A")).toBe("");
    expect(echoOf("\x03")).toBe("");
    expect(echoOf("a\tb")).toBe("a\tb");
  });

  it("follows a change of the settings right away", () => {
    const { line, events } = open();
    line.write("a\r");
    typing = { lineEnding: "crlf", localEcho: true };
    line.write("b\r");
    expect(sent()).toEqual(["a\r", "b\r\n"]);
    expect(events.onData.mock.calls).toEqual([["b\r\n"]]);
  });
});

describe("the serial link", () => {
  it("names the port and the line, or only the line in a browser", () => {
    expect(link().detail).toBe("COM3 | 9600 8N1");
    expect(link("").detail).toBe("9600 8N1");
  });

  it("puts a character split over two reads back together", () => {
    const { events } = open();
    device.onOpen();
    expect(events.onOpen).toHaveBeenCalled();
    device.onData(new Uint8Array([0x61, 0xc3]));
    device.onData(new Uint8Array([0xa9]));
    expect(events.onData.mock.calls).toEqual([["a"], ["é"]]);
  });

  it("puts reasons into words", () => {
    const { events } = open();
    device.onWarning("writeFailed");
    expect(onWarning).toHaveBeenCalledWith("errors.writeFailed");
    device.onClose("unplugged");
    expect(events.onClose).toHaveBeenCalledWith("errors.unplugged");
    device.onClose("recordingRequired");
    expect(events.onClose).toHaveBeenLastCalledWith(
      "features.session-recording.live.refused",
    );
  });

  it("passes the size and the recording on", () => {
    const { events, line } = open();
    line.resize!(100, 30);
    expect(port.resize).toHaveBeenCalledWith(100, 30);
    device.onRecording({ active: true, required: false });
    expect(events.onRecording).toHaveBeenCalledWith({
      active: true,
      required: false,
    });
  });

  it("sends a break from the tools menu, only while a port is open", () => {
    const { target, line } = open();
    const [tool] = target.tools!();
    expect(tool.label).toBe("sendBreak");
    tool.run();
    expect(port.sendBreak).toHaveBeenCalledTimes(1);
    device.onClose("unplugged");
    tool.run();
    expect(port.sendBreak).toHaveBeenCalledTimes(1);
    line.close();
    expect(port.close).toHaveBeenCalled();
  });
});
