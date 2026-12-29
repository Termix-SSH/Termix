import type { IMarker, Terminal } from "@xterm/xterm";
import i18n from "@/i18n/i18n";
import { dateFormatPrefs, formatTime } from "@/lib/format";

/** xterm moves every marker on every line it drops, so there is an end to it. */
export const MAX_TIMES = 1000;
/** Narrower than this, the seconds are left out. */
const NARROW_PX = 520;
/** The times are a bit smaller than the text they stand beside. */
const SCALE = 0.85;
/** Room between the times and what stands right of them. */
const GAP_PX = 6;
/** Room left of the times, to the edge of the terminal. */
const EDGE_PX = 4;
const DEFAULT_FONT_SIZE = 14;

interface Stamp {
  marker: IMarker;
  at: Date;
  text: string;
  /** The format `text` was written in. */
  format: number;
}

interface Look {
  size: number;
  family: string;
  color: string;
  seconds: boolean;
  prefs: object;
  language: string;
}

function textWidth(text: string, size: number, family: string): number {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return text.length * size * 0.6;
  context.font = `${size}px ${family}`;
  return context.measureText(text).width;
}

/**
 * The time beside output: one marker where a new second's output starts, drawn
 * left of the text. Nothing goes into the buffer, so copies stay clean.
 */
export class TimeColumn {
  /** Room it needs left of the text, in px. */
  width = 0;
  private stamps: Stamp[] = [];
  private second = -1;
  /** A time waiting for a new line to stand beside. */
  private pending: number | null = null;
  private look: Look | null = null;
  private format = 0;
  /** Read on resize only: reading it on every frame would force a layout. */
  private narrow = false;
  private readonly column = document.createElement("div");
  private readonly listeners: Array<{ dispose: () => void }>;

  constructor(
    private readonly term: Terminal,
    private readonly onWidth: () => void,
  ) {
    this.column.className =
      "tmx-time-column pointer-events-none absolute inset-y-0 inset-e-full flex select-none flex-col overflow-hidden whitespace-nowrap opacity-60";
    this.column.setAttribute("aria-hidden", "true");
    term.element?.querySelector(".xterm-screen")?.append(this.column);
    this.listeners = [
      term.onLineFeed(() => {
        if (this.pending !== null) this.place();
      }),
      term.onRender(() => this.draw()),
      term.onResize(() => this.readRoom()),
      term.buffer.onBufferChange((buffer) => {
        if (buffer.type === "alternate") this.dropUnused();
        // Back from a full screen program, onto the line its prompt takes.
        // Back from one: once its cursor is restored, its prompt's line.
        else this.term.write("", () => this.placeAtLineStart());
        this.draw();
      }),
    ];
    i18n.on("languageChanged", this.redraw);
    this.readRoom();
    this.measure();
  }

  /** Call right before live output is written. */
  beforeWrite(data: string): void {
    const now = Date.now();
    const second = Math.floor(now / 1000);
    if (second === this.second) return;
    this.second = second;
    // A line break first means the output starts on the next line.
    const breaks = data.startsWith("\n") || data.startsWith("\r\n");
    // Runs once everything written before is on the screen.
    this.term.write("", () => {
      this.pending = now;
      if (!breaks) this.placeAtLineStart();
    });
  }

  /** Output drawn again has no true time. */
  beforeReplay(): void {
    this.second = -1;
    this.term.write("", () => {
      this.pending = null;
    });
  }

  /** Keeps the column left of whatever else sits beside the text. */
  offset(px: number): void {
    this.column.style.marginInlineEnd = `${px + GAP_PX}px`;
  }

  /** After a font has loaded, which changes how wide the times are. */
  remeasure(): void {
    this.readRoom();
    this.look = null;
    this.draw();
  }

  clear(): void {
    this.pending = null;
    this.second = -1;
    for (const stamp of this.stamps.splice(0)) stamp.marker.dispose();
    this.draw();
  }

  dispose(): void {
    i18n.off("languageChanged", this.redraw);
    for (const listener of this.listeners) listener.dispose();
    for (const stamp of this.stamps.splice(0)) stamp.marker.dispose();
    this.column.remove();
  }

  /** A time set for a line that a full screen program then left empty. */
  private dropUnused(): void {
    const last = this.stamps.at(-1);
    if (!last) return;
    const line = this.term.buffer.normal.getLine(last.marker.line);
    if (!line?.translateToString(true)) last.marker.dispose();
  }

  private placeAtLineStart(): void {
    if (this.term.buffer.active.cursorX === 0) this.place();
  }

  private place(): void {
    const at = this.pending;
    const buffer = this.term.buffer.active;
    if (at === null || buffer.type !== "normal") return;
    const line = buffer.baseY + buffer.cursorY;
    // A line keeps its first time, so the next new one gets this.
    for (let i = this.stamps.length - 1; i >= 0; i--) {
      if (this.stamps[i].marker.line === line) return;
    }
    this.pending = null;
    const marker = this.term.registerMarker(0);
    const stamp: Stamp = { marker, at: new Date(at), text: "", format: -1 };
    this.stamps.push(stamp);
    // Gone with the scrollback, or with a cleared screen.
    marker.onDispose(() => {
      const index = this.stamps.indexOf(stamp);
      if (index < 0) return;
      // The newest line was wiped, so what comes next needs a time again.
      if (index === this.stamps.length - 1) this.second = -1;
      this.stamps.splice(index, 1);
    });
    if (this.stamps.length > MAX_TIMES) this.stamps.shift()?.marker.dispose();
  }

  private readRoom(): void {
    this.narrow = (this.term.element?.clientWidth || NARROW_PX) < NARROW_PX;
  }

  private redraw = (): void => {
    this.draw();
  };

  /** Follows the font, the theme, the room and the user's time format. */
  private measure(): boolean {
    const { options } = this.term;
    const look: Look = {
      size: (options.fontSize ?? DEFAULT_FONT_SIZE) * SCALE,
      family: options.fontFamily || "monospace",
      color: options.theme?.foreground ?? "",
      seconds: !this.narrow,
      prefs: dateFormatPrefs(),
      language: i18n.language,
    };
    const last = this.look;
    if (
      last &&
      (Object.keys(look) as (keyof Look)[]).every(
        (key) => look[key] === last[key],
      )
    ) {
      return false;
    }
    this.look = look;
    this.format += 1;
    const widest = formatTime(new Date(), { seconds: look.seconds })
      .replace(/\d+/, "00")
      .replace(/\d/g, "0");
    const text = Math.ceil(textWidth(widest, look.size, look.family));
    const width = text + GAP_PX + EDGE_PX;
    const style = this.column.style;
    style.width = `${text}px`;
    style.fontFamily = look.family;
    style.fontSize = `${look.size}px`;
    style.color = look.color;
    if (width === this.width) return false;
    this.width = width;
    return true;
  }

  private label(stamp: Stamp): string {
    if (stamp.format !== this.format) {
      stamp.format = this.format;
      stamp.text = formatTime(stamp.at, { seconds: this.look?.seconds });
    }
    return stamp.text;
  }

  private draw(): void {
    if (this.measure()) this.onWidth();
    const buffer = this.term.buffer.active;
    // Full screen programs draw their own screen.
    const hidden = buffer.type !== "normal";
    this.column.style.visibility = hidden ? "hidden" : "";
    if (hidden) return;
    const { rows } = this.term;
    while (this.column.childElementCount < rows) {
      const row = document.createElement("div");
      row.className = "flex min-h-0 flex-1 items-center justify-end";
      this.column.append(row);
    }
    while (this.column.childElementCount > rows) {
      this.column.lastElementChild?.remove();
    }
    const texts = new Array<string>(rows).fill("");
    for (const stamp of this.stamps) {
      const row = stamp.marker.line - buffer.viewportY;
      if (row >= 0 && row < rows) texts[row] = this.label(stamp);
    }
    texts.forEach((text, row) => {
      const cell = this.column.children[row];
      if (cell.textContent !== text) cell.textContent = text;
    });
  }
}
