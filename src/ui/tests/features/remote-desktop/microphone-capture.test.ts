import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canUseMicrophone,
  startCapture,
} from "@/features/remote-desktop/microphone-capture";

const state = vi.hoisted(() => ({
  resamples: true,
  contexts: [] as { sampleRate: number; close: () => Promise<void> }[],
  nodes: [] as { port: { onmessage: ((event: object) => void) | null } }[],
  resume: undefined as unknown as () => Promise<void>,
  addModule: undefined as unknown as (url: string) => Promise<void>,
}));
const track = () => ({
  stop: vi.fn(),
  enabled: true,
  onended: null as (() => void) | null,
});
let tracks: ReturnType<typeof track>[] = [];

beforeEach(() => {
  tracks = [track()];
  state.resamples = true;
  state.contexts = [];
  state.nodes = [];
  state.addModule = vi.fn(async () => {});
  state.resume = async () => {};
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: vi.fn(async () => ({ getAudioTracks: () => tracks })),
    },
  });
  vi.stubGlobal(
    "AudioContext",
    class {
      sampleRate: number;
      state = "running";
      destination = {};
      audioWorklet = { addModule: (url: string) => state.addModule(url) };
      close = vi.fn(async () => {});
      resume = () => state.resume();
      constructor(options?: { sampleRate: number }) {
        this.sampleRate = options?.sampleRate ?? 48000;
        state.contexts.push(this);
      }
      createMediaStreamSource() {
        if (this.sampleRate !== 48000 && !state.resamples)
          throw new DOMException("other rate", "NotSupportedError");
        return { connect: (node: object) => node };
      }
    },
  );
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = { onmessage: null };
      connect = vi.fn();
      constructor() {
        state.nodes.push(this);
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const events = () => ({ onPcm: vi.fn(), onEnded: vi.fn() });
const parts = (count: number) =>
  Array.from({ length: count }, () => [new Float32Array(128).fill(0.5)]);

describe("startCapture", () => {
  it("hands out one piece of sound in the format that was asked for", async () => {
    const on = events();
    await startCapture({ rate: 16000, channels: 2 }, on);
    expect(state.contexts[0].sampleRate).toBe(16000);
    state.nodes[0].port.onmessage?.({ data: parts(8) });
    expect(on.onPcm).toHaveBeenCalledOnce();
    // One sample waits for the next piece.
    expect(on.onPcm.mock.calls[0][0]).toHaveLength((8 * 128 - 1) * 4);
  });

  it("resamples itself where the browser can't", async () => {
    state.resamples = false;
    const on = events();
    await startCapture({ rate: 16000, channels: 1 }, on);
    expect(state.contexts).toHaveLength(2);
    expect(state.contexts[0].close).toHaveBeenCalled();
    state.nodes[0].port.onmessage?.({ data: parts(9) });
    expect(on.onPcm.mock.calls[0][0]).toHaveLength(384 * 2);
  });

  it("mutes, stops and tells when the device is gone", async () => {
    const on = events();
    const capture = await startCapture({ rate: 48000, channels: 1 }, on);
    capture.setMuted(true);
    expect(tracks[0].enabled).toBe(false);
    capture.setMuted(false);
    expect(tracks[0].enabled).toBe(true);
    tracks[0].onended?.();
    expect(on.onEnded).toHaveBeenCalledOnce();
    capture.stop();
    expect(tracks[0].stop).toHaveBeenCalled();
    expect(state.contexts[0].close).toHaveBeenCalled();
  });

  it("lets go of the microphone when the rest fails", async () => {
    state.addModule = async () => {
      throw new Error("no");
    };
    await expect(
      startCapture({ rate: 48000, channels: 1 }, events()),
    ).rejects.toThrow("no");
    expect(tracks[0].stop).toHaveBeenCalled();
  });

  it("does not claim to be on while the browser plays no sound at all", async () => {
    vi.useFakeTimers();
    state.resume = () => new Promise(() => {});
    const capture = startCapture({ rate: 48000, channels: 1 }, events());
    const failed = expect(capture).rejects.toThrow("did not start");
    await vi.advanceTimersByTimeAsync(3000);
    await failed;
    vi.useRealTimers();
    expect(tracks[0].stop).toHaveBeenCalled();
  });
});

it("is only offered over https or on localhost", () => {
  expect(canUseMicrophone()).toBe(true);
  vi.stubGlobal("isSecureContext", false);
  expect(canUseMicrophone()).toBe(false);
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("navigator", {});
  expect(canUseMicrophone()).toBe(false);
});
