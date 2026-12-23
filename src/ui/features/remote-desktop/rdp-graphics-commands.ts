/** One command of the engine's graphics stream, see native/.../graphics.rs. */
export type GraphicsCommand =
  | { op: "reset"; width: number; height: number }
  | { op: "create"; surface: number; width: number; height: number }
  | { op: "delete"; surface: number }
  /** A target width of 0 keeps the surface's own size. */
  | {
      op: "map";
      surface: number;
      x: number;
      y: number;
      width: number;
      height: number;
    }
  | { op: "fill"; surface: number; color: string; rects: Rect[] }
  | { op: "copy"; from: number; to: number; rect: Rect; points: Point[] }
  | { op: "store"; surface: number; slot: number; rect: Rect }
  | { op: "paint"; slot: number; surface: number; points: Point[] }
  | { op: "evict"; slot: number }
  | { op: "image"; surface: number; x: number; y: number; data: Uint8Array }
  | {
      op: "video";
      surface: number;
      view: VideoView;
      rects: Rect[];
      data: Uint8Array;
    }
  | { op: "end"; frame: number };

/** Right and bottom are exclusive. */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Point {
  x: number;
  y: number;
}

/** The normal 4:2:0 picture, or the rest of the colours of a 4:4:4 one. */
export type VideoView = "main" | "chroma1" | "chroma2";

const VIEWS: VideoView[] = ["main", "chroma1", "chroma2"];

class Reader {
  private at = 0;
  private readonly view: DataView;

  constructor(private readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  get done(): boolean {
    return this.at >= this.data.length;
  }

  u8(): number {
    return this.view.getUint8(this.at++);
  }

  /** As a canvas takes it. */
  color(): string {
    const bytes = [this.u8(), this.u8(), this.u8()];
    return `#${bytes.map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  }

  u16(): number {
    this.at += 2;
    return this.view.getUint16(this.at - 2, true);
  }

  u32(): number {
    this.at += 4;
    return this.view.getUint32(this.at - 4, true);
  }

  rect(): Rect {
    return {
      left: this.u16(),
      top: this.u16(),
      right: this.u16(),
      bottom: this.u16(),
    };
  }

  list<T>(read: () => T): T[] {
    const count = this.u32();
    const out: T[] = [];
    for (let i = 0; i < count; i++) out.push(read());
    return out;
  }

  point(): Point {
    return { x: this.u16(), y: this.u16() };
  }

  bytes(): Uint8Array {
    const length = this.u32();
    this.at += length;
    if (this.at > this.data.length) throw new RangeError("Cut off");
    return this.data.subarray(this.at - length, this.at);
  }
}

function readCommand(from: Reader): GraphicsCommand {
  const code = from.u8();
  switch (code) {
    case 1:
      return { op: "reset", width: from.u32(), height: from.u32() };
    case 2:
      return {
        op: "create",
        surface: from.u16(),
        width: from.u16(),
        height: from.u16(),
      };
    case 3:
      return { op: "delete", surface: from.u16() };
    case 4:
      return {
        op: "map",
        surface: from.u16(),
        x: from.u32(),
        y: from.u32(),
        width: from.u32(),
        height: from.u32(),
      };
    case 5:
      return {
        op: "fill",
        surface: from.u16(),
        color: from.color(),
        rects: from.list(() => from.rect()),
      };
    case 6:
      return {
        op: "copy",
        from: from.u16(),
        to: from.u16(),
        rect: from.rect(),
        points: from.list(() => from.point()),
      };
    case 7:
      return {
        op: "store",
        surface: from.u16(),
        slot: from.u16(),
        rect: from.rect(),
      };
    case 8:
      return {
        op: "paint",
        slot: from.u16(),
        surface: from.u16(),
        points: from.list(() => from.point()),
      };
    case 9:
      return { op: "evict", slot: from.u16() };
    case 10:
      return {
        op: "image",
        surface: from.u16(),
        x: from.u16(),
        y: from.u16(),
        data: from.bytes(),
      };
    case 11:
      return {
        op: "video",
        surface: from.u16(),
        view: VIEWS[from.u8()],
        rects: from.list(() => from.rect()),
        data: from.bytes(),
      };
    case 12:
      return { op: "end", frame: from.u32() };
    default:
      throw new RangeError(`Unknown command ${code}`);
  }
}

export function readCommands(data: Uint8Array): GraphicsCommand[] {
  const reader = new Reader(data);
  const out: GraphicsCommand[] = [];
  while (!reader.done) out.push(readCommand(reader));
  return out;
}

/** Puts batches back together from blobs. Each starts with its length. */
export class BatchReader {
  private chunks: Uint8Array[] = [];
  private size = 0;

  push(chunk: Uint8Array): Uint8Array[] {
    this.chunks.push(chunk);
    this.size += chunk.length;
    const out: Uint8Array[] = [];
    for (;;) {
      if (this.size < 4) return out;
      if (this.chunks[0].length < 4) this.join();
      const first = this.chunks[0];
      const length =
        (first[0] | (first[1] << 8) | (first[2] << 16) | (first[3] << 24)) >>>
        0;
      if (this.size < 4 + length) return out;
      this.join();
      const all = this.chunks[0];
      out.push(all.subarray(4, 4 + length));
      const rest = all.subarray(4 + length);
      this.chunks = rest.length ? [rest] : [];
      this.size = rest.length;
    }
  }

  private join(): void {
    if (this.chunks.length < 2) return;
    const all = new Uint8Array(this.size);
    let at = 0;
    for (const chunk of this.chunks) {
      all.set(chunk, at);
      at += chunk.length;
    }
    this.chunks = [all];
  }
}

/** What a decoder has to know about an H.264 picture before it gets it. */
export function inspectH264(data: Uint8Array): {
  key: boolean;
  /** Like avc1.640028, when the picture brings its own settings. */
  codec: string | null;
} {
  let key = false;
  let codec: string | null = null;
  for (let i = 0; i + 3 < data.length; i++) {
    if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 1) continue;
    const type = data[i + 3] & 0x1f;
    if (type === 7 && i + 6 < data.length) {
      const hex = [data[i + 4], data[i + 5], data[i + 6]].map((byte) =>
        byte.toString(16).padStart(2, "0"),
      );
      codec = `avc1.${hex.join("")}`;
    }
    // Slices come last, nothing after the first one matters here.
    if (type === 5) key = true;
    if (type === 5 || type === 1) break;
    i += 3;
  }
  return { key, codec };
}
