import { inspectH264 } from "./rdp-graphics-commands";

/** High profile, big enough for a 4K screen. Every Windows version fits. */
const PROBE_CODEC = "avc1.640033";
/** A decoder that keeps a picture this long holds it back for good. */
const STALL_MS = 2500;

/**
 * Decoding on the graphics card is slower here: the pictures are read back to
 * put the colours together, and some cards hold pictures back.
 */
const PREFERENCES: HardwareAcceleration[] = [
  "prefer-software",
  "no-preference",
];
/** What Windows sends, whatever the video itself says. */
const COLORS: VideoColorSpaceInit = {
  primaries: "bt709",
  transfer: "bt709",
  matrix: "bt709",
  fullRange: true,
};
let preference: HardwareAcceleration = "no-preference";
let answer: Promise<boolean> | null = null;

async function probe(): Promise<boolean> {
  if (typeof VideoDecoder === "undefined") return false;
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) return false;
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  for (const hardwareAcceleration of PREFERENCES) {
    try {
      const result = await VideoDecoder.isConfigSupported({
        codec: PROBE_CODEC,
        hardwareAcceleration,
        optimizeForLatency: true,
      });
      if (!result.supported) continue;
      preference = hardwareAcceleration;
      return true;
    } catch {
      // Not this way.
    }
  }
  return false;
}

/** Whether this browser can play the H.264 of an RDP session. */
export function supportsH264(): Promise<boolean> {
  answer ??= probe().catch(() => false);
  return answer;
}

interface Waiting {
  resolve: (frame: VideoFrame) => void;
  reject: (error: Error) => void;
}

/** One H.264 stream. Every picture sent in gives one picture back. */
export class PictureDecoder {
  private decoder: VideoDecoder | null = null;
  private codec = "";
  private time = 0;
  private readonly waiting = new Map<number, Waiting>();
  /** Decoded and not drawn yet. Each holds memory until it is closed. */
  private readonly untaken = new Map<number, VideoFrame>();

  /** Starts at once, so decoding runs while earlier frames are drawn. */
  decode(data: Uint8Array): () => Promise<VideoFrame> {
    const timestamp = ++this.time;
    const picture = new Promise<VideoFrame>((resolve, reject) => {
      this.waiting.set(timestamp, { resolve, reject });
    });
    // Whoever draws hears about it, or nobody when the session ended.
    picture.catch(() => {});
    try {
      const { key, codec } = inspectH264(data);
      if (codec && (codec !== this.codec || !this.decoder)) this.open(codec);
      if (!this.decoder) throw new Error("No settings for the video yet");
      this.decoder.decode(
        new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp, data }),
      );
    } catch (error) {
      this.fail(error as Error);
    }
    return () => {
      const timer = setTimeout(
        () => this.fail(new Error("The decoder holds pictures back")),
        STALL_MS,
      );
      return picture
        .then((frame) => {
          this.untaken.delete(timestamp);
          return frame;
        })
        .finally(() => clearTimeout(timer));
    };
  }

  close(): void {
    this.fail(new Error("Closed"));
    for (const frame of this.untaken.values()) frame.close();
    this.untaken.clear();
    if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
    this.decoder = null;
  }

  private open(codec: string): void {
    if (this.decoder && this.decoder.state !== "closed") {
      // The old settings end here, but what they still decode is needed.
      const old = this.decoder;
      old.flush().then(
        () => old.close(),
        () => {},
      );
    }
    this.codec = codec;
    this.decoder = new VideoDecoder({
      output: (frame) => {
        const entry = this.waiting.get(frame.timestamp);
        this.waiting.delete(frame.timestamp);
        if (!entry) {
          frame.close();
          return;
        }
        this.untaken.set(frame.timestamp, frame);
        entry.resolve(frame);
      },
      error: (error) => this.fail(error),
    });
    this.decoder.configure({
      codec,
      colorSpace: COLORS,
      hardwareAcceleration: preference,
      optimizeForLatency: true,
    });
  }

  private fail(error: Error): void {
    for (const { reject } of this.waiting.values()) reject(error);
    this.waiting.clear();
  }
}
