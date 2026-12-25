import { afterEach, describe, expect, it, vi } from "vitest";
import { PAGE_SANDBOX } from "../../../../backend/http/page-proxy/headers.js";
import {
  canPlayH264,
  keyboardLockRequest,
  STREAM_SANDBOX,
} from "@/features/remote-desktop/moonlight-embed";

describe("keyboardLockRequest", () => {
  const frame = {} as Window;
  // What a sandboxed frame posts from.
  const origin = "null";
  const data = { type: "REQUEST_KEYBOARD_LOCK", keys: ["Escape", 3] };

  it("reads a request from the stream frame", () => {
    expect(
      keyboardLockRequest({ data, origin, source: frame as never }, frame),
    ).toEqual(["Escape"]);
  });

  it("locks every key when none are named", () => {
    expect(
      keyboardLockRequest(
        {
          data: { type: "REQUEST_KEYBOARD_LOCK" },
          origin,
          source: frame as never,
        },
        frame,
      ),
    ).toBeUndefined();
  });

  it("ignores other frames, origins and messages", () => {
    const other = {} as Window;
    expect(
      keyboardLockRequest({ data, origin, source: other as never }, frame),
    ).toBeNull();
    expect(
      keyboardLockRequest(
        { data, origin: "https://evil.example", source: frame as never },
        frame,
      ),
    ).toBeNull();
    // The same frame with the shell's own origin has left its sandbox.
    expect(
      keyboardLockRequest(
        { data, origin: location.origin, source: frame as never },
        frame,
      ),
    ).toBeNull();
    expect(
      keyboardLockRequest(
        { data: { type: "other" }, origin, source: frame as never },
        frame,
      ),
    ).toBeNull();
    expect(
      keyboardLockRequest({ data, origin, source: frame as never }, null),
    ).toBeNull();
  });
});

describe("the frame's sandbox", () => {
  it("never shares the shell's origin and matches the server's", () => {
    expect(STREAM_SANDBOX).not.toContain("allow-same-origin");
    expect(STREAM_SANDBOX.split(" ").sort()).toEqual([...PAGE_SANDBOX].sort());
  });
});

describe("canPlayH264", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is true when WebCodecs can decode H.264", async () => {
    vi.stubGlobal("VideoDecoder", {
      isConfigSupported: async () => ({ supported: true }),
    });
    expect(await canPlayH264()).toBe(true);
  });

  it("is true when WebRTC can receive H.264", async () => {
    vi.stubGlobal("RTCRtpReceiver", {
      getCapabilities: () => ({ codecs: [{ mimeType: "video/H264" }] }),
    });
    expect(await canPlayH264()).toBe(true);
  });

  it("falls back to media source", async () => {
    vi.stubGlobal("VideoDecoder", {
      isConfigSupported: async () => ({ supported: false }),
    });
    vi.stubGlobal("MediaSource", { isTypeSupported: () => true });
    expect(await canPlayH264()).toBe(true);
  });

  it("is false when neither can", async () => {
    vi.stubGlobal("VideoDecoder", {
      isConfigSupported: async () => {
        throw new Error("no");
      },
    });
    vi.stubGlobal("MediaSource", { isTypeSupported: () => false });
    expect(await canPlayH264()).toBe(false);
  });
});
