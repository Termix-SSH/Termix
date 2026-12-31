import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { instruction, sourceOf } from "../sample";

const stage = vi.hoisted(() => ({
  width: 0,
  height: 0,
  drawn: 0,
  destroyed: 0,
  unsupported: false,
}));
vi.mock("@/features/session-recording/player/desktop-stage", () => ({
  DesktopStage: class {
    constructor(_parent: unknown, onUnsupported: () => void) {
      if (stage.unsupported) onUnsupported();
    }
    get width() {
      return stage.width;
    }
    get height() {
      return stage.height;
    }
    apply() {}
    busy = () => false;
    // The size is only there once the pictures are drawn.
    settle = async () => {
      stage.width = 101;
      stage.height = 51;
    };
    drawTo() {
      stage.drawn++;
    }
    destroy() {
      stage.destroyed++;
    }
  },
}));

import {
  canMakeVideo,
  makeVideo,
} from "@/features/session-recording/export/video";

const encoded: Array<{ at: number; key: boolean }> = [];
let configs: VideoEncoderConfig[] = [];
let supported: (codec: string) => boolean = () => true;

class FakeEncoder {
  static isConfigSupported = async ({ codec }: { codec: string }) => ({
    supported: supported(codec),
  });
  state = "configured";
  encodeQueueSize = 0;
  constructor(private readonly init: VideoEncoderInit) {}
  configure(config: VideoEncoderConfig) {
    configs.push(config);
  }
  encode(frame: { timestamp: number }, options: { keyFrame: boolean }) {
    encoded.push({ at: frame.timestamp / 1000, key: options.keyFrame });
    this.init.output(
      {
        timestamp: frame.timestamp,
        type: options.keyFrame ? "key" : "delta",
        byteLength: 1,
        copyTo: () => {},
      } as unknown as EncodedVideoChunk,
      {},
    );
  }
  flush = async () => {};
  close() {
    this.state = "closed";
  }
}

beforeEach(() => {
  Object.assign(stage, {
    width: 0,
    height: 0,
    drawn: 0,
    destroyed: 0,
    unsupported: false,
  });
  encoded.length = 0;
  configs = [];
  supported = () => true;
  vi.stubGlobal("VideoEncoder", FakeEncoder);
  vi.stubGlobal(
    "VideoFrame",
    class {
      timestamp: number;
      constructor(_canvas: unknown, init: { timestamp: number }) {
        this.timestamp = init.timestamp;
      }
      close() {}
    },
  );
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext = () => ({});
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const change = (at: number) =>
  instruction("rect", 0, 0, 0, 1, 1) + instruction("sync", at);
const make = (
  file: string,
  durationMs: number,
  signal = new AbortController().signal,
  onProgress = vi.fn(),
) =>
  makeVideo(
    sourceOf(file),
    { startMs: 0, durationMs, sizeBytes: file.length, points: [] },
    { onProgress, signal },
  );

describe("making a video", () => {
  it("films every change and keeps still time in the file", async () => {
    const onProgress = vi.fn();
    const file = await make(
      change(0) + change(10) + change(20) + change(1000) + change(7000),
      12_000,
      undefined,
      onProgress,
    );
    expect(file.type).toBe("video/webm");
    // Even sides, which encoders need.
    expect(configs).toMatchObject([
      { codec: "vp09.00.41.08", width: 102, height: 52 },
    ]);
    const times = encoded.map(({ at }) => at);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(times).size).toBe(times.length);
    expect(times[0]).toBeLessThan(50);
    expect(times).toContain(1000);
    expect(times).toContain(7000);
    expect(times.at(-1)).toBeGreaterThanOrEqual(10_000);
    // The two changes 10 ms apart share a picture.
    expect(stage.drawn).toBe(4);
    expect(encoded[0].key).toBe(true);
    const keys = encoded.filter(({ key }) => key);
    expect(keys.length).toBeGreaterThan(1);
    expect(keys.length).toBeLessThan(encoded.length);
    expect(onProgress).toHaveBeenCalled();
    expect(stage.destroyed).toBe(1);
  });

  it("falls back to VP8, or says the browser can't", async () => {
    supported = (codec) => codec === "vp8";
    expect(await canMakeVideo()).toBe(true);
    await make(change(0), 10);
    expect(configs[0].codec).toBe("vp8");
    supported = () => false;
    expect(await canMakeVideo()).toBe(false);
    await expect(make(change(0), 10)).rejects.toThrow("can't make");
    vi.stubGlobal("VideoEncoder", undefined);
    expect(await canMakeVideo()).toBe(false);
  });

  it("stops when cancelled, and cleans up", async () => {
    const stop = new AbortController();
    stop.abort();
    await expect(
      make(change(0) + change(1000), 2000, stop.signal),
    ).rejects.toThrow();
    expect(stage.destroyed).toBe(1);
  });

  it("fails for a recording without a picture or with an unknown one", async () => {
    await expect(make(instruction("sync", 5), 10)).rejects.toThrow(
      "no picture",
    );
    stage.unsupported = true;
    await expect(make(change(0), 10)).rejects.toThrow("can't play");
  });
});
