import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ fetch: vi.fn(), wsUrl: vi.fn() }));
vi.mock("@/lib/plugin-transport", () => ({
  pluginFetch: m.fetch,
  pluginWsUrl: m.wsUrl,
}));

import {
  recordFromPage,
  type PageRecorder,
} from "@/features/session-recording/page-recorder";

class FakeSocket {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  bufferedAmount = 0;
  sent: Array<Record<string, unknown>> = [];
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (event: { data: string }) => void;
  constructor() {
    FakeSocket.all.push(this);
  }
  send(raw: string) {
    this.sent.push(JSON.parse(raw));
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
  up() {
    this.readyState = 1;
    this.onopen?.();
  }
  says(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

const policy = (body: object, status = 200) =>
  m.fetch.mockResolvedValue({
    status,
    ok: status < 400,
    json: async () => body,
  });
const events = { onRecording: vi.fn(), onRefused: vi.fn() };
const start = () =>
  recordFromPage({ target: "9600 8N1", cols: 80, rows: 24 }, events);
const socket = async (index = 0) => {
  await vi.waitFor(() => expect(FakeSocket.all[index]).toBeTruthy());
  FakeSocket.all[index].up();
  return FakeSocket.all[index];
};

async function recorded(required = false) {
  policy({ on: true, required });
  const pending = start();
  const ws = await socket();
  ws.says({ type: "recording", active: true, required });
  return { ws, recorder: (await pending) as PageRecorder };
}

beforeEach(() => {
  vi.clearAllMocks();
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  m.wsUrl.mockResolvedValue({ url: "ws://x/upload", protocols: [] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a session only the page sees", () => {
  it("sends nothing at all while recording is off", async () => {
    policy({ on: false, required: false });
    const recorder = (await start()) as PageRecorder;
    recorder.output("secret");
    recorder.end();
    expect(FakeSocket.all).toHaveLength(0);
  });

  it("goes ahead when the feature is turned off, but not when nobody answers", async () => {
    policy({ pluginId: "session-recording" }, 503);
    expect(await start()).toBeTypeOf("object");
    policy({ error: "Bad gateway" }, 502);
    expect(await start()).toBe("recordingUnknown");
    policy({ error: "busy" }, 503);
    expect(await start()).toBe("recordingUnknown");
    m.fetch.mockRejectedValue(new Error("offline"));
    expect(await start()).toBe("recordingUnknown");
  });

  it("sends what happens, in pieces the server takes", async () => {
    const { ws, recorder } = await recorded();
    expect(ws.sent).toEqual([
      { type: "start", target: "9600 8N1", cols: 80, rows: 24 },
    ]);
    expect(events.onRecording).toHaveBeenCalledWith({
      active: true,
      required: false,
    });
    recorder.output("a".repeat(100_000));
    recorder.input("ls\r");
    recorder.resize(100, 30);
    expect(
      ws.sent.slice(1).map(({ type, data }) => [type, String(data).length]),
    ).toEqual([
      ["output", 65_536],
      ["output", 34_464],
      ["input", 3],
      ["resize", 9],
    ]);
    recorder.end();
    recorder.end();
    expect(ws.sent.at(-1)).toEqual({ type: "end" });
    expect(ws.readyState).toBe(3);
    expect(events.onRecording).toHaveBeenCalledTimes(1);
  });

  it("starts and stops by hand", async () => {
    policy({ on: false, required: false });
    const recorder = (await start()) as PageRecorder;
    recorder.setOn(false);
    expect(FakeSocket.all).toHaveLength(0);
    recorder.setOn(true);
    const ws = await socket();
    ws.says({ type: "recording", active: false, required: false });
    await vi.waitFor(() =>
      expect(ws.sent.at(-1)).toEqual({ type: "record", on: true }),
    );
    recorder.output("not yet");
    expect(ws.sent.at(-1)).toEqual({ type: "record", on: true });
    ws.says({ type: "recording", active: true, required: false });
    recorder.output("now");
    expect(ws.sent.at(-1)).toEqual({ type: "output", data: "now" });
    recorder.setOn(false);
    expect(ws.sent.at(-1)).toEqual({ type: "record", on: false });
  });

  it("says when starting by hand did not work", async () => {
    policy({ on: false, required: false });
    const recorder = (await start()) as PageRecorder;
    m.wsUrl.mockResolvedValue(null);
    recorder.setOn(true);
    await vi.waitFor(() =>
      expect(events.onRecording).toHaveBeenCalledWith(
        expect.objectContaining({ active: false, cutShort: "failed" }),
      ),
    );
  });

  it("marks a lost recording and lets the session go on", async () => {
    const { ws, recorder } = await recorded();
    ws.close();
    expect(events.onRecording).toHaveBeenLastCalledWith({
      active: false,
      required: false,
      cutShort: "lost",
    });
    recorder.output("more");
    expect(events.onRefused).not.toHaveBeenCalled();
  });

  it("gives up on a server that can't keep up", async () => {
    const { ws, recorder } = await recorded();
    ws.bufferedAmount = 5 * 1024 * 1024;
    recorder.output("x");
    expect(ws.readyState).toBe(3);
  });
});

describe("a session that has to be recorded", () => {
  it("ends when its recording does", async () => {
    const { ws } = await recorded(true);
    ws.says({ type: "error", code: "RECORDING_REQUIRED" });
    ws.close();
    expect(events.onRefused).toHaveBeenCalledTimes(1);
  });

  it("does not open when the recording can't start", async () => {
    policy({ on: true, required: true });
    const pending = start();
    (await socket()).close();
    expect(await pending).toBe("recordingRequired");
    expect(events.onRefused).not.toHaveBeenCalled();
    m.wsUrl.mockRejectedValue(new Error("no"));
    expect(await start()).toBe("recordingRequired");
  });

  it("does not wait forever, and a session that may go without opens", async () => {
    vi.useFakeTimers();
    policy({ on: true, required: false });
    const pending = start();
    await vi.advanceTimersByTimeAsync(10_001);
    expect(await pending).toBeTypeOf("object");
    expect(events.onRecording).toHaveBeenCalledWith({
      active: false,
      required: false,
      cutShort: "failed",
    });
  });
});
