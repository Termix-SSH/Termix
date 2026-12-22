/** A small WebM file writer: one video track, with an index to seek by. */

const CLUSTER_MS = 5000;
/** Handed to the browser in parts this big, so it can keep them on disk. */
const PART_BYTES = 8 * 1024 * 1024;

const ID = {
  ebml: 0x1a45dfa3,
  segment: 0x18538067,
  info: 0x1549a966,
  tracks: 0x1654ae6b,
  cluster: 0x1f43b675,
  cues: 0x1c53bb6b,
} as const;

function idBytes(id: number): number[] {
  const bytes: number[] = [];
  for (let rest = id; rest > 0; rest = Math.floor(rest / 256)) {
    bytes.unshift(rest % 256);
  }
  return bytes;
}

/** A length in the 8 byte form, which holds any size. */
function lengthBytes(length: number): number[] {
  const bytes: number[] = [];
  let rest = length;
  for (let i = 0; i < 7; i++) {
    bytes.unshift(rest % 256);
    rest = Math.floor(rest / 256);
  }
  return [0x01, ...bytes];
}

function numberBytes(value: number): number[] {
  const bytes: number[] = [];
  let rest = value;
  do {
    bytes.unshift(rest % 256);
    rest = Math.floor(rest / 256);
  } while (rest > 0);
  return bytes;
}

const element = (id: number, body: number[]): number[] => [
  ...idBytes(id),
  ...lengthBytes(body.length),
  ...body,
];
const number = (id: number, value: number) => element(id, numberBytes(value));
const text = (id: number, value: string) =>
  element(id, [...new TextEncoder().encode(value)]);
function float(id: number, value: number): number[] {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  return element(id, [...new Uint8Array(view.buffer)]);
}

export interface EncodedFrame {
  /** Milliseconds since the start. */
  at: number;
  key: boolean;
  bytes: Uint8Array<ArrayBuffer>;
}

export class WebmWriter {
  private parts: BlobPart[] = [];
  private pending: Uint8Array<ArrayBuffer>[] = [];
  private pendingBytes = 0;
  private bodyBytes = 0;
  private cluster: { at: number; blocks: Uint8Array<ArrayBuffer>[] } | null =
    null;
  private readonly cues: Array<{ at: number; offset: number }> = [];

  constructor(
    private readonly track: {
      codec: "V_VP9" | "V_VP8";
      width: number;
      height: number;
    },
  ) {}

  add({ at, key, bytes }: EncodedFrame): void {
    const time = Math.round(at);
    if (!this.cluster || (key && time - this.cluster.at >= CLUSTER_MS)) {
      this.closeCluster();
      this.cluster = { at: time, blocks: [] };
    }
    const offset = time - this.cluster.at;
    const body = [0x81, (offset >> 8) & 0xff, offset & 0xff, key ? 0x80 : 0];
    this.cluster.blocks.push(
      new Uint8Array([
        ...idBytes(0xa3),
        ...lengthBytes(body.length + bytes.length),
        ...body,
      ]),
      bytes,
    );
  }

  finish(durationMs: number): Blob {
    this.closeCluster();
    const head = [
      ...element(ID.info, [
        ...number(0x2ad7b1, 1_000_000),
        ...float(0x4489, durationMs),
        ...text(0x4d80, "Termix"),
        ...text(0x5741, "Termix"),
      ]),
      ...element(
        ID.tracks,
        element(0xae, [
          ...number(0xd7, 1),
          ...number(0x73c5, 1),
          ...number(0x83, 1),
          ...text(0x86, this.track.codec),
          ...element(0xe0, [
            ...number(0xb0, this.track.width),
            ...number(0xba, this.track.height),
          ]),
        ]),
      ),
    ];
    const cues = element(
      ID.cues,
      this.cues.flatMap(({ at, offset }) =>
        element(0xbb, [
          ...number(0xb3, at),
          ...element(0xb7, [
            ...number(0xf7, 1),
            ...number(0xf1, head.length + offset),
          ]),
        ]),
      ),
    );
    this.push(new Uint8Array(cues));
    this.flush();
    const start = [
      ...element(ID.ebml, [
        ...number(0x4286, 1),
        ...number(0x42f7, 1),
        ...number(0x42f2, 4),
        ...number(0x42f3, 8),
        ...text(0x4282, "webm"),
        ...number(0x4287, 4),
        ...number(0x4285, 2),
      ]),
      ...idBytes(ID.segment),
      ...lengthBytes(head.length + this.bodyBytes),
      ...head,
    ];
    return new Blob([new Uint8Array(start), ...this.parts], {
      type: "video/webm",
    });
  }

  private closeCluster(): void {
    if (!this.cluster) return;
    const { at, blocks } = this.cluster;
    this.cues.push({ at, offset: this.bodyBytes });
    const time = number(0xe7, at);
    const length = blocks.reduce((sum, block) => sum + block.length, 0);
    this.push(
      new Uint8Array([
        ...idBytes(ID.cluster),
        ...lengthBytes(time.length + length),
        ...time,
      ]),
    );
    for (const block of blocks) this.push(block);
    this.cluster = null;
  }

  private push(bytes: Uint8Array<ArrayBuffer>): void {
    this.pending.push(bytes);
    this.pendingBytes += bytes.length;
    this.bodyBytes += bytes.length;
    if (this.pendingBytes >= PART_BYTES) this.flush();
  }

  private flush(): void {
    if (this.pending.length > 0) this.parts.push(new Blob(this.pending));
    this.pending = [];
    this.pendingBytes = 0;
  }
}
