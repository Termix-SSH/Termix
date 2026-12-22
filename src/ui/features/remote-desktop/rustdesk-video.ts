import type Guacamole from "guacamole-common-js";

/** What the built-in engine sends RustDesk video as; matches the worker. */
export const RUSTDESK_VIDEO_MIMETYPE = "video/x-termix-rustdesk";
export const RUSTDESK_DISPLAYS_ARGUMENT = "rustdesk-display";
export const RUSTDESK_REFRESH_ARGUMENT = "rustdesk-refresh";
const FRAME_KEY = 1;
const FRAME_END = 2;
/** With this many frames waiting, the player skips to the next key frame. */
const MAX_QUEUE = 30;
/** Decoder errors in a row before the browser counts as unable to play it. */
const MAX_FAILURES = 3;

const CODECS: Record<string, string> = {
  vp9: "vp09.00.10.08",
  av1: "av01.0.08M.08",
  vp8: "vp8",
};

/** Codecs this browser can decode, best first, for the connect request. */
export async function supportedRustdeskCodecs(): Promise<string> {
  if (typeof VideoDecoder === "undefined") return "";
  const out: string[] = [];
  for (const [name, codec] of Object.entries(CODECS)) {
    try {
      const result = await VideoDecoder.isConfigSupported({ codec });
      if (result.supported) out.push(name);
    } catch {
      // Not this one.
    }
  }
  return out.join(",");
}

function base64Bytes(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function join(chunks: Uint8Array[]): Uint8Array {
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export interface RustdeskVideoHooks {
  /** This browser can not play the video. */
  onUnsupported: () => void;
  /** Frames were lost: the picture needs a new key frame. */
  onRefresh: () => void;
}

export interface RustdeskVideoPlayer extends Guacamole.VideoPlayer {
  close(): void;
  /** Frames sent to the decoder that are not drawn yet. */
  waiting(): number;
}

/**
 * Plays one RustDesk video stream into a layer with WebCodecs. Returns null
 * for anything that is not RustDesk video, so other players still get it.
 */
export function rustdeskVideoPlayer(
  stream: Guacamole.InputStream,
  layer: Guacamole.Layer,
  mimetype: string,
  hooks: RustdeskVideoHooks,
): RustdeskVideoPlayer | null {
  if (!mimetype.startsWith(RUSTDESK_VIDEO_MIMETYPE)) return null;
  const codec = CODECS[/codec=(\w+)/.exec(mimetype)?.[1] ?? ""];
  if (!codec || typeof VideoDecoder === "undefined") {
    hooks.onUnsupported();
    return null;
  }
  const canvas = layer.getCanvas();
  const context = canvas.getContext("2d");
  let pending: Uint8Array[] = [];
  let needKey = true;
  let timestamp = 0;
  let closed = false;
  let failures = 0;
  let sent = 0;
  let drawn = 0;
  let decoder: VideoDecoder;

  const lost = () => {
    needKey = true;
    hooks.onRefresh();
  };
  const open = () => {
    decoder = new VideoDecoder({
      output: (frame) => {
        failures = 0;
        drawn++;
        if (context && canvas.width > 0 && canvas.height > 0) {
          context.drawImage(frame, 0, 0, canvas.width, canvas.height);
        }
        frame.close();
      },
      // An error closes the decoder, so the next key frame needs a new one.
      error: () => {
        if (closed) return;
        failures++;
        drawn = sent;
        if (failures > MAX_FAILURES) {
          hooks.onUnsupported();
          return;
        }
        open();
        lost();
      },
    });
    decoder.configure({ codec, optimizeForLatency: true });
  };
  open();

  stream.onblob = (data) => {
    if (closed || decoder.state === "closed") return;
    const bytes = base64Bytes(data);
    if (bytes.length === 0) return;
    const flags = bytes[0];
    pending.push(bytes.subarray(1));
    if (!(flags & FRAME_END)) return;
    const frame = join(pending);
    pending = [];
    const key = (flags & FRAME_KEY) !== 0;
    if (!key) {
      if (needKey) return;
      if (decoder.decodeQueueSize > MAX_QUEUE) {
        lost();
        return;
      }
    }
    needKey = false;
    try {
      decoder.decode(
        new EncodedVideoChunk({
          type: key ? "key" : "delta",
          timestamp: (timestamp += 16_000),
          data: frame,
        }),
      );
      sent++;
    } catch {
      lost();
    }
  };
  const close = () => {
    closed = true;
    pending = [];
    if (decoder.state !== "closed") decoder.close();
  };
  stream.onend = close;

  return {
    sync: () => {},
    close,
    waiting: () => (closed ? 0 : Math.max(0, sent - drawn)),
  };
}

export interface RustdeskDisplays {
  current: number;
  list: Array<{ index: number; name: string; width: number; height: number }>;
}

/** The monitor list the engine sends as an argv stream. */
export function readRustdeskDisplays(
  stream: Guacamole.InputStream,
  StringReader: typeof Guacamole.StringReader,
  onDisplays: (displays: RustdeskDisplays) => void,
): void {
  const reader = new StringReader(stream);
  let text = "";
  reader.ontext = (chunk) => {
    text += chunk;
  };
  reader.onend = () => {
    try {
      const parsed = JSON.parse(text) as RustdeskDisplays;
      if (Array.isArray(parsed.list)) onDisplays(parsed);
    } catch {
      // Ignore a bad list.
    }
  };
}
