import type { RecordingIndex } from "@/types/session-recording/api";
import type { ByteSource } from "../player/byte-source";
import { DesktopStage } from "../player/desktop-stage";
import { desktopParser, FrameReader } from "../player/frames";
import { WebmWriter } from "./webm";

/** Changes closer together than this share one picture. */
const FRAME_MS = 1000 / 30;
/** Players lose their place in a file with nothing for longer than this. */
const MOST_STILL_MS = 2000;
const MAX_QUEUE = 8;
const MAX_SIDE = 3840;

const CODECS = [
  { codec: "vp09.00.41.08", name: "V_VP9" },
  { codec: "vp8", name: "V_VP8" },
] as const;

interface VideoSetup {
  name: "V_VP9" | "V_VP8";
  config: VideoEncoderConfig;
}

async function setupFor(
  width: number,
  height: number,
): Promise<VideoSetup | null> {
  if (typeof VideoEncoder === "undefined") return null;
  for (const { codec, name } of CODECS) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      // Screens are mostly still, so this is a ceiling more than a rate.
      bitrate: Math.min(12e6, Math.max(1.5e6, width * height * 3)),
      latencyMode: "realtime",
    };
    const { supported } = await VideoEncoder.isConfigSupported(config).catch(
      () => ({ supported: false }),
    );
    if (supported) return { name, config };
  }
  return null;
}

/** Whether this browser can make a video file at all. */
export const canMakeVideo = async (): Promise<boolean> =>
  (await setupFor(1280, 720)) !== null;

const even = (size: number) => Math.max(2, Math.round(size / 2) * 2);

/**
 * Plays a remote desktop recording as fast as it goes and films it. The size
 * is the first one of the recording; when it changes, black bars fill it up.
 */
export async function makeVideo(
  source: ByteSource,
  index: RecordingIndex,
  options: { onProgress: (percent: number) => void; signal: AbortSignal },
): Promise<Blob> {
  const { signal, onProgress } = options;
  const parent = document.createElement("div");
  let unsupported = false;
  const stage = new DesktopStage(parent, () => {
    unsupported = true;
  });
  const reader = new FrameReader(source, desktopParser(index.startMs));
  let encoder: VideoEncoder | null = null;
  let failure: Error | null = null;
  let writer: WebmWriter | null = null;
  let canvas: OffscreenCanvas | null = null;
  let context: OffscreenCanvasRenderingContext2D | null = null;

  const check = () => {
    signal.throwIfAborted();
    if (failure) throw failure;
    if (unsupported) throw new Error("This browser can't play the recording");
  };

  const open = async () => {
    const scale = Math.min(1, MAX_SIDE / Math.max(stage.width, stage.height));
    const width = even(stage.width * scale);
    const height = even(stage.height * scale);
    const setup = await setupFor(width, height);
    if (!setup) throw new Error("This browser can't make the video");
    canvas = new OffscreenCanvas(width, height);
    context = canvas.getContext("2d", { alpha: false });
    writer = new WebmWriter({ codec: setup.name, width, height });
    encoder = new VideoEncoder({
      output: (chunk) => {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        writer!.add({
          at: chunk.timestamp / 1000,
          key: chunk.type === "key",
          bytes,
        });
      },
      error: (error) => {
        failure = error;
      },
    });
    encoder.configure(setup.config);
  };

  let lastAt = 0;
  let keyAt = -Infinity;
  const film = async (at: number, redraw: boolean) => {
    if (redraw) await stage.settle();
    if (!stage.width || !stage.height) return;
    if (!encoder) await open();
    if (redraw) {
      stage.drawTo(context!, canvas!.width, canvas!.height);
    }
    while (encoder!.encodeQueueSize > MAX_QUEUE) {
      await new Promise((resolve) => setTimeout(resolve, 2));
      check();
    }
    const keyFrame = at - keyAt >= 5000;
    if (keyFrame) keyAt = at;
    const frame = new VideoFrame(canvas!, { timestamp: Math.round(at * 1000) });
    encoder!.encode(frame, { keyFrame });
    frame.close();
  };

  try {
    let filmed = -Infinity;
    let changed = false;
    let told = 0;
    const fillStill = async (until: number) => {
      while (encoder && until - filmed > MOST_STILL_MS) {
        filmed += MOST_STILL_MS;
        await film(filmed, false);
      }
    };
    for (;;) {
      const frame = reader.peek();
      if (!frame) {
        check();
        if (await reader.fill()) continue;
        break;
      }
      if (changed && frame.at - filmed >= FRAME_MS) {
        // What changed since the last picture was done by the frame before.
        await film(Math.max(filmed + FRAME_MS, lastAt), true);
        filmed = Math.max(filmed + FRAME_MS, lastAt);
        changed = false;
        check();
      }
      await fillStill(frame.at);
      reader.take();
      stage.apply(frame);
      if (stage.busy()) await stage.settle();
      changed ||= frame.active;
      lastAt = frame.at;
      const percent = index.durationMs
        ? (frame.at / index.durationMs) * 100
        : 100;
      if (percent - told >= 1) {
        told = percent;
        onProgress(percent);
      }
    }
    if (changed) {
      filmed = Math.max(lastAt, filmed + 1);
      await film(filmed, true);
    }
    await fillStill(index.durationMs);
    check();
    if (!encoder || !writer) throw new Error("The recording has no picture");
    await (encoder as VideoEncoder).flush();
    check();
    return (writer as WebmWriter).finish(Math.max(index.durationMs, lastAt));
  } finally {
    if (encoder && (encoder as VideoEncoder).state !== "closed") {
      (encoder as VideoEncoder).close();
    }
    stage.destroy();
  }
}
