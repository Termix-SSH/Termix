import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LINE_SETTINGS } from "@/types/serial/settings";
import type { SerialDeviceEvents } from "@/features/serial/device";

const m = vi.hoisted(() => ({ record: vi.fn() }));
vi.mock("@/features/session-recording/page-recorder", () => ({
  recordFromPage: m.record,
}));

import { recordedDevice } from "@/features/serial/recorded-device";

const recorder = {
  output: vi.fn(),
  input: vi.fn(),
  resize: vi.fn(),
  setOn: vi.fn(),
  end: vi.fn(),
};
const port = { write: vi.fn(), sendBreak: vi.fn(), close: vi.fn() };
const openPort = vi.fn();
let device: SerialDeviceEvents;
const bytes = (text: string) => new TextEncoder().encode(text);

function open() {
  const events = {
    onOpen: vi.fn(),
    onData: vi.fn(),
    onRecording: vi.fn(),
    onClose: vi.fn(),
    onWarning: vi.fn(),
  };
  const connection = recordedDevice({ name: "", open: openPort }).open(
    DEFAULT_LINE_SETTINGS,
    events,
    { cols: 80, rows: 24 },
  );
  return { events, connection };
}

beforeEach(() => {
  vi.clearAllMocks();
  openPort.mockImplementation((_line, events) => {
    device = events;
    return port;
  });
  m.record.mockResolvedValue(recorder);
});

describe("a browser port that is recorded", () => {
  it("opens the port once the recording is decided, and records both ways", async () => {
    const { events, connection } = open();
    expect(openPort).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(openPort).toHaveBeenCalled());
    expect(m.record).toHaveBeenCalledWith(
      { target: "9600 8N1", cols: 80, rows: 24 },
      expect.anything(),
    );
    device.onOpen();
    expect(events.onOpen).toHaveBeenCalled();
    // A character split over two reads is recorded whole.
    device.onData(new Uint8Array([0x61, 0xc3]));
    device.onData(new Uint8Array([0xa9]));
    expect(recorder.output.mock.calls).toEqual([["a"], ["é"]]);
    expect(events.onData).toHaveBeenCalledTimes(2);
    connection.write(bytes("ls\r"));
    expect(recorder.input).toHaveBeenCalledWith("ls\r");
    expect(port.write).toHaveBeenCalledWith(bytes("ls\r"));
    connection.resize!(100, 30);
    expect(recorder.resize).toHaveBeenLastCalledWith(100, 30);
    connection.setRecording!(false);
    expect(recorder.setOn).toHaveBeenCalledWith(false);
    connection.sendBreak();
    expect(port.sendBreak).toHaveBeenCalled();
    const [, told] = m.record.mock.calls[0];
    told.onRecording({ active: true, required: false });
    expect(events.onRecording).toHaveBeenCalled();
    device.onClose("unplugged");
    expect(recorder.end).toHaveBeenCalledTimes(1);
    expect(events.onClose.mock.calls).toEqual([["unplugged"]]);
  });

  it.each(["recordingRequired", "recordingUnknown"])(
    "never opens the port on %s",
    async (refusal) => {
      m.record.mockResolvedValue(refusal);
      const { events } = open();
      await vi.waitFor(() =>
        expect(events.onClose.mock.calls).toEqual([[refusal]]),
      );
      expect(openPort).not.toHaveBeenCalled();
    },
  );

  it("closes the port when a required recording ends", async () => {
    const { events } = open();
    await vi.waitFor(() => expect(openPort).toHaveBeenCalled());
    m.record.mock.calls[0][1].onRefused();
    expect(port.close).toHaveBeenCalled();
    expect(events.onClose.mock.calls).toEqual([["recordingRequired"]]);
  });

  it("closes quietly, also before it is decided", async () => {
    const first = open();
    first.connection.close();
    await vi.waitFor(() => expect(recorder.end).toHaveBeenCalled());
    expect(openPort).not.toHaveBeenCalled();
    const next = open();
    await vi.waitFor(() => expect(openPort).toHaveBeenCalled());
    next.connection.close();
    next.connection.close();
    expect(port.close).toHaveBeenCalledTimes(1);
    expect(next.events.onClose).not.toHaveBeenCalled();
  });
});
