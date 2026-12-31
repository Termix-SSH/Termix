import {
  readInstructions,
  type RecordedInstruction,
} from "@/types/session-recording/guacamole";
import { chunkEnd, joinBytes, type ByteSource } from "./byte-source";

/** What happens at one moment of a recording. */
export interface Frame<Data> {
  /** Milliseconds since the start. */
  at: number;
  /** The byte after it, where reading can go on. */
  end: number;
  /** Something changed on the screen. */
  active: boolean;
  data: Data;
}

/** Frames out of the bytes at an offset, and how many bytes were left over. */
export type FrameParser<Data> = (
  bytes: Uint8Array,
  at: number,
  last: boolean,
) => { frames: Frame<Data>[]; rest: number; damaged?: boolean };

export type TerminalEvent =
  | { type: "output"; text: string }
  | { type: "size"; cols: number; rows: number };

const decoder = new TextDecoder();
const NEW_LINE = 0x0a;

const size = (cols: unknown, rows: unknown): TerminalEvent | null =>
  Number(cols) > 0 && Number(rows) > 0
    ? { type: "size", cols: Number(cols), rows: Number(rows) }
    : null;

function terminalEvent(
  line: string,
): { at: number; data: TerminalEvent } | null {
  let row: unknown;
  try {
    row = JSON.parse(line);
  } catch {
    // Cut off, or damaged. The next line is fine again.
    return null;
  }
  if (Array.isArray(row)) {
    const [time, type, data] = row as [number, string, string];
    if (!Number.isFinite(time) || typeof data !== "string") return null;
    const event: TerminalEvent | null =
      type === "o"
        ? { type: "output", text: data }
        : type === "r"
          ? size(...(data.split("x") as [string, string]))
          : null;
    return event && { at: time * 1000, data: event };
  }
  const header = row as { width?: unknown; height?: unknown } | null;
  const first = header && size(header.width, header.height);
  return first ? { at: 0, data: first } : null;
}

export const parseTerminal: FrameParser<TerminalEvent> = (bytes, at, last) => {
  const frames: Frame<TerminalEvent>[] = [];
  let start = 0;
  while (start < bytes.length) {
    let end = bytes.indexOf(NEW_LINE, start);
    if (end < 0) {
      if (!last) break;
      end = bytes.length;
    }
    const event = terminalEvent(decoder.decode(bytes.subarray(start, end)));
    start = Math.min(end + 1, bytes.length);
    if (event) {
      const active = event.data.type === "output";
      frames.push({ ...event, end: at + start, active });
    }
  }
  return { frames, rest: bytes.length - start };
};

/** Recordings of old versions that are only text show all at once. */
export const parseText: FrameParser<TerminalEvent> = (bytes, at) => {
  const text = decoder.decode(bytes).replace(/\r?\n/g, "\r\n");
  return {
    frames: [
      {
        at: 0,
        end: at + bytes.length,
        active: false,
        data: { type: "output", text },
      },
    ],
    rest: 0,
  };
};

/**
 * When an instruction happened. A sync ends a frame. The pointer also moves
 * between frames, and has its own time for that.
 */
function timeOf(
  { opcode, args }: RecordedInstruction,
  between: boolean,
): number | null {
  if (opcode === "sync") return Number(args[0]) || 0;
  return opcode === "mouse" && between ? Number(args[3]) || null : null;
}

/** Drawn by nobody: time passing, and messages for a live client. */
const QUIET = new Set(["sync", "nop", "key", "name", "ready"]);

export function desktopParser(
  startMs: number,
): FrameParser<RecordedInstruction[]> {
  return (bytes, at, last) => {
    const { instructions, damaged } = readInstructions(bytes, at);
    const frames: Frame<RecordedInstruction[]>[] = [];
    let data: RecordedInstruction[] = [];
    let done = at;
    for (const instruction of instructions) {
      const time = timeOf(instruction, data.length === 0);
      data.push(instruction);
      if (time === null) continue;
      frames.push({
        at: Math.max(0, time - startMs),
        end: instruction.end,
        active: data.some(({ opcode }) => !QUIET.has(opcode)),
        data,
      });
      data = [];
      done = instruction.end;
    }
    if (last && data.length > 0) {
      // The end of a cut off recording, or a part that is no whole frame.
      done = data[data.length - 1].end;
      const time = frames.at(-1)?.at ?? 0;
      frames.push({ at: time, end: done, active: false, data });
    }
    return { frames, rest: at + bytes.length - done, damaged };
  };
}

/** Reads the frames of a recording in order, from a byte offset on. */
export class FrameReader<Data> {
  private frames: Frame<Data>[] = [];
  private next = 0;
  private rest: Uint8Array = new Uint8Array(0);
  private filling: Promise<boolean> | null = null;
  /** Everything is read. Frames may still be waiting. */
  done = false;

  constructor(
    private readonly source: ByteSource,
    private readonly parse: FrameParser<Data>,
    private at = 0,
  ) {}

  peek(): Frame<Data> | undefined {
    return this.frames[this.next];
  }

  take(): Frame<Data> | undefined {
    return this.frames[this.next++];
  }

  /** Reads further. False at the end of the recording. */
  fill(): Promise<boolean> {
    if (this.done) return Promise.resolve(false);
    this.filling ??= this.read().finally(() => {
      this.filling = null;
    });
    return this.filling;
  }

  /** The first waiting frame that matches, reading on until there is one. */
  async find(
    matches: (frame: Frame<Data>) => boolean,
  ): Promise<Frame<Data> | null> {
    let index = this.next;
    for (;;) {
      for (; index < this.frames.length; index++) {
        if (matches(this.frames[index])) return this.frames[index];
      }
      const left = index - this.next;
      if (!(await this.fill())) return null;
      index = this.next + left;
    }
  }

  private async read(): Promise<boolean> {
    const start = this.at;
    const bytes = await this.source.read(start, chunkEnd(start));
    this.at = start + bytes.length;
    const last = this.at >= this.source.size || bytes.length === 0;
    const all = this.rest.length > 0 ? joinBytes([this.rest, bytes]) : bytes;
    const { frames, rest, damaged } = this.parse(
      all,
      this.at - all.length,
      last,
    );
    this.rest = rest > 0 ? all.slice(all.length - rest) : new Uint8Array(0);
    this.frames =
      this.next < this.frames.length
        ? this.frames.slice(this.next).concat(frames)
        : frames;
    this.next = 0;
    this.done = last || damaged === true;
    return true;
  }
}
