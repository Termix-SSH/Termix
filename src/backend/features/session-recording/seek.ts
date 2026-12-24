import {
  KEYFRAME_OPCODE,
  readInstructions,
  type RecordedInstruction,
} from "../../../types/session-recording/guacamole.js";
import type {
  RecordingIndex,
  SeekPoint,
} from "../../../types/session-recording/api.js";
import type { PlainRecording } from "./crypto.js";
import { castEvents } from "./text.js";

const TAIL = 256 * 1024;
const RUSTDESK_VIDEO = "video/x-termix-rustdesk";
const FRAME_KEY = 1;
const FRAME_END = 2;
const MAX_CACHED = 32;

type Range = [start: number, end: number];

/** Finds the length of a desktop recording and where a player can start. */
class DesktopIndexer {
  private first: number | null = null;
  private last = 0;
  private readonly points: SeekPoint[] = [];
  private screen: Range | null = null;
  private cursor: Range | null = null;
  private video: { stream: string; opener: Range } | null = null;
  private newFrame = true;

  add({ opcode, args, start, end }: RecordedInstruction): void {
    switch (opcode) {
      case "sync": {
        const time = Number(args[0]);
        if (!Number.isFinite(time)) return;
        this.first ??= time;
        this.last = Math.max(this.last, time);
        return;
      }
      case "mouse":
        // The pointer can move long after the last change on the screen.
        if (this.first !== null) {
          this.last = Math.max(this.last, Number(args[3]) || 0);
        }
        return;
      case KEYFRAME_OPCODE:
        this.point(start);
        return;
      case "size":
        // The cursor is drawn on layer -1 right before it is shown.
        if (args[0] === "0") this.screen = [start, end];
        else if (args[0] === "-1") this.cursor = [start, end];
        return;
      case "cursor":
        if (this.cursor) this.cursor = [this.cursor[0], end];
        return;
      case "video":
        this.video = args[2]?.startsWith(RUSTDESK_VIDEO)
          ? { stream: args[0], opener: [start, end] }
          : null;
        this.newFrame = true;
        return;
      case "blob":
        if (
          this.video &&
          args[0] === this.video.stream &&
          args[1] !== undefined
        ) {
          this.videoBlob(args[1], start);
        }
    }
  }

  result(sizeBytes: number): RecordingIndex {
    return {
      startMs: this.first ?? 0,
      durationMs: this.first === null ? 0 : this.last - this.first,
      sizeBytes,
      points: this.points,
    };
  }

  private videoBlob(data: string, start: number): void {
    const flags = Buffer.from(data.slice(0, 4), "base64")[0] ?? 0;
    if (this.newFrame && flags & FRAME_KEY) {
      const before = [this.screen, this.cursor, this.video!.opener].filter(
        (range): range is Range => range !== null,
      );
      this.point(start, before);
    }
    this.newFrame = (flags & FRAME_END) !== 0;
  }

  private point(offset: number, before?: Range[]): void {
    const at = this.first === null ? 0 : this.last - this.first;
    this.points.push(before ? { at, offset, before } : { at, offset });
  }
}

async function indexDesktop(
  recording: PlainRecording,
): Promise<RecordingIndex> {
  const indexer = new DesktopIndexer();
  let rest = Buffer.alloc(0);
  let at = 0;
  for await (const chunk of recording.read()) {
    const bytes = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk;
    const read = readInstructions(bytes, at);
    for (const instruction of read.instructions) indexer.add(instruction);
    if (read.damaged) break;
    at += bytes.length - read.rest;
    rest = Buffer.from(bytes.subarray(bytes.length - read.rest));
  }
  return indexer.result(recording.size);
}

async function indexTerminal(
  recording: PlainRecording,
): Promise<RecordingIndex> {
  let last = 0;
  // The first line of a tail is a cut off one, which is skipped.
  for (const start of [Math.max(0, recording.size - TAIL), 0]) {
    for await (const [time] of castEvents(recording.read(start))) last = time;
    if (last > 0 || start === 0) break;
  }
  return {
    startMs: 0,
    durationMs: Math.round(last * 1000),
    sizeBytes: recording.size,
    points: [],
  };
}

/** Kept in memory, since a player asks again each time it opens. */
export function createIndexes() {
  const cached = new Map<string, Promise<RecordingIndex>>();
  return (
    id: number,
    format: string | null,
    recording: PlainRecording,
  ): Promise<RecordingIndex> => {
    const key = `${id}:${recording.size}`;
    let index = cached.get(key);
    if (!index) {
      index =
        format === "guacamole"
          ? indexDesktop(recording)
          : indexTerminal(recording);
      index.catch(() => cached.delete(key));
    }
    cached.delete(key);
    cached.set(key, index);
    if (cached.size > MAX_CACHED) cached.delete(cached.keys().next().value!);
    return index;
  };
}
