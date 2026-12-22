import { StringDecoder } from "node:string_decoder";
import type { RecordingMatch } from "../../../types/session-recording/api.js";

const ESC = "\x1b";
/** A cursor move can't make a line longer than this. */
const MAX_LINE = 10_000;
const ALTERNATE_SCREEN = new Set(["?47", "?1047", "?1049"]);

type Mode = "text" | "escape" | "csi" | "string" | "stringEscape";

/**
 * Turns terminal output into the lines a person saw. Line edits like a
 * progress bar count, full screen programs like vim are left out.
 */
export class LineReader {
  private line: string[] = [];
  private column = 0;
  private lineAt: number | null = null;
  private mode: Mode = "text";
  private csi = "";
  private fullScreen = false;

  /** `at` is when the line's first character came, `endedAt` its last. */
  constructor(
    private readonly onLine: (
      text: string,
      at: number,
      endedAt: number,
    ) => void,
  ) {}

  write(data: string, at: number): void {
    for (const char of data) this.step(char, at);
  }

  end(at: number): void {
    if (this.line.length > 0) this.newLine(at);
  }

  private step(char: string, at: number): void {
    switch (this.mode) {
      case "text":
        return this.text(char, at);
      case "escape":
        if (char === "[") {
          this.mode = "csi";
          this.csi = "";
        } else if ("]P_^X".includes(char)) {
          this.mode = "string";
        } else if (char < " " || char > "/") {
          // Anything from space to slash has one more character to come.
          this.mode = "text";
        }
        return;
      case "csi":
        if (char >= "@" && char <= "~") {
          this.mode = "text";
          this.command(char, at);
        } else if (char === ESC) {
          this.mode = "escape";
        } else if (this.csi.length < 64) {
          this.csi += char;
        }
        return;
      case "string":
        if (char === "\x07" || char === "\x9c") this.mode = "text";
        else if (char === ESC) this.mode = "stringEscape";
        return;
      case "stringEscape":
        this.mode = "text";
        if (char !== "\\") {
          this.mode = "escape";
          this.step(char, at);
        }
    }
  }

  private text(char: string, at: number): void {
    if (char === ESC) {
      this.mode = "escape";
    } else if (char === "\x9b") {
      this.mode = "csi";
      this.csi = "";
    } else if (this.fullScreen) {
      return;
    } else if (char === "\n") {
      this.newLine(at);
    } else if (char === "\r") {
      this.column = 0;
    } else if (char === "\b") {
      this.column = Math.max(0, this.column - 1);
    } else if (char === "\t") {
      this.moveTo(this.column + 8 - (this.column % 8));
      this.lineAt ??= at;
    } else if (!isControl(char)) {
      this.lineAt ??= at;
      this.fill();
      this.line[this.column] = char;
      this.moveTo(this.column + 1);
    }
  }

  private command(final: string, at: number): void {
    if (final === "h" || final === "l") {
      if (this.csi.split(";").some((mode) => ALTERNATE_SCREEN.has(mode))) {
        this.fullScreen = final === "h";
      }
      return;
    }
    if (this.fullScreen) return;
    const number = Number.parseInt(this.csi, 10);
    const count = Math.min(Math.max(number || 1, 1), MAX_LINE);
    switch (final) {
      case "C":
        return this.moveTo(this.column + count);
      case "D":
        return this.moveTo(this.column - count);
      case "G":
        return this.moveTo(count - 1);
      case "K":
        if (number === 2) this.line = [];
        else if (number === 1) this.line.fill(" ", 0, this.column + 1);
        else this.line.length = Math.min(this.line.length, this.column);
        return;
      case "P":
        this.line.splice(this.column, count);
        return;
      case "X":
        this.line.fill(" ", this.column, this.column + count);
        return;
      case "@":
        if (this.column >= this.line.length) return;
        this.line.splice(
          this.column,
          0,
          ...new Array(Math.min(count, MAX_LINE - this.line.length)).fill(" "),
        );
        return;
      case "H":
      case "J":
        // The screen is drawn again; what stood on this line was seen.
        if (this.line.length > 0) this.newLine(at);
    }
  }

  private moveTo(column: number): void {
    this.column = Math.min(Math.max(column, 0), MAX_LINE - 1);
  }

  private fill(): void {
    while (this.line.length < this.column) this.line.push(" ");
  }

  private newLine(at: number): void {
    this.onLine(this.line.join("").trimEnd(), this.lineAt ?? at, at);
    this.line = [];
    this.column = 0;
    this.lineAt = null;
  }
}

/** Control characters, and the ones that reorder the text around them. */
function isControl(char: string): boolean {
  const code = char.codePointAt(0)!;
  return (
    code < 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0x2028 && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

type CastEvent = [time: number, type: string, data: string];

/** The events of an asciicast, one at a time. Damaged lines are skipped. */
export async function* castEvents(
  chunks: AsyncIterable<Buffer>,
): AsyncGenerator<CastEvent> {
  const decoder = new StringDecoder("utf8");
  let rest = "";
  const parse = (line: string): CastEvent | null => {
    if (!line.startsWith("[")) return null;
    try {
      const event = JSON.parse(line) as CastEvent;
      return Number.isFinite(event[0]) && typeof event[2] === "string"
        ? event
        : null;
    } catch {
      return null;
    }
  };
  for await (const chunk of chunks) {
    const lines = (rest + decoder.write(chunk)).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      const event = parse(line);
      if (event) yield event;
    }
  }
  const last = parse(rest);
  if (last) yield last;
}

/**
 * An asciicast as plain text, in pieces. With startedAt every line starts
 * with the UTC time its first character arrived.
 */
export async function* castToText(
  chunks: AsyncIterable<Buffer>,
  startedAt: string | null,
): AsyncGenerator<string> {
  const start = startedAt ? Date.parse(startedAt) : Number.NaN;
  let out = "";
  const reader = new LineReader((text, at) => {
    if (startedAt) {
      const time = new Date(start + Math.round(at * 1000));
      const label = Number.isFinite(time.getTime())
        ? time.toISOString()
        : `+${at.toFixed(3)}s`;
      out += `[${label}] ${text}`.trimEnd();
    } else {
      out += text;
    }
    out += "\n";
  });
  let last = 0;
  for await (const [time, type, data] of castEvents(chunks)) {
    if (type !== "o") continue;
    last = time;
    reader.write(data, time);
    if (out.length > 64 * 1024) {
      yield out;
      out = "";
    }
  }
  reader.end(last);
  if (out) yield out;
}

const MAX_LINE_SHOWN = 300;

/** The lines of a terminal recording that hold the text, in any case. */
export async function searchCast(
  chunks: AsyncIterable<Buffer>,
  query: string,
  limit: number,
  stopped: () => boolean = () => false,
): Promise<{ matches: RecordingMatch[]; more: boolean }> {
  const wanted = query.toLowerCase();
  const matches: RecordingMatch[] = [];
  const reader = new LineReader((text, _at, endedAt) => {
    if (matches.length > limit) return;
    const found = text.toLowerCase().indexOf(wanted);
    if (found < 0) return;
    const start = Math.max(0, found - MAX_LINE_SHOWN / 2);
    matches.push({
      at: endedAt,
      line: text.slice(start, start + MAX_LINE_SHOWN).trim(),
    });
  });
  let last = 0;
  for await (const [time, type, data] of castEvents(chunks)) {
    if (stopped() || matches.length > limit) break;
    if (type !== "o") continue;
    last = time;
    reader.write(data, time);
  }
  reader.end(last);
  return { matches: matches.slice(0, limit), more: matches.length > limit };
}
