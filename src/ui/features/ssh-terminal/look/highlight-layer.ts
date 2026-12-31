/**
 * Colors the highlights on the rows in view with xterm decorations. The
 * buffer stays as the program wrote it, so copied text and the data sent to
 * the shell never change.
 */
import type { IDecoration, IDisposable, IMarker, Terminal } from "@xterm/xterm";
import type { HighlightRule } from "../../../../types/ssh-terminal/terminal-settings";
import { linearRegexReady, loadLinearRegex } from "../lib/linear-regex";
import {
  MAX_HIGHLIGHT_LINE,
  compileHighlights,
  highlightSpans,
  type CompiledHighlight,
  type HighlightSpan,
} from "./highlights";

/** Time one frame may spend matching; the rest waits for the next. */
const FRAME_BUDGET_MS = 8;
const CACHE_SIZE = 500;
/** How far a wrapped line is followed above and below the view. */
const MAX_WRAPPED_ROWS = 50;
const HEX = /^#[0-9a-f]{6}$/i;

interface Drawn {
  /** The line's first row. */
  marker: IMarker;
  /** Its other rows, when it wraps. */
  wrapped: IMarker[];
  /** What the decorations were made for. */
  key: string;
  decorations: IDecoration[];
}

interface Segment {
  row: number;
  x: number;
  width: number;
  color: string;
}

export class HighlightLayer {
  private rules: HighlightRule[] = [];
  private compiled: CompiledHighlight[] = [];
  private drawn: Drawn[] = [];
  private readonly spans = new Map<string, HighlightSpan[]>();
  private frame: number | null = null;
  private disposed = false;
  private readonly undo: IDisposable[];

  constructor(private readonly term: Terminal) {
    const schedule = () => this.schedule();
    this.undo = [
      term.onRender(schedule),
      term.onScroll(schedule),
      term.onResize(schedule),
      // Markers of the other screen point at this one's rows.
      term.buffer.onBufferChange(() => {
        this.clear();
        this.schedule();
      }),
    ];
  }

  set(rules: HighlightRule[]): void {
    this.rules = rules;
    this.compile();
    if (rules.some((rule) => rule.regex) && !linearRegexReady()) {
      void loadLinearRegex().then(() => {
        if (!this.disposed && this.rules === rules) this.compile();
      });
    }
  }

  /** The theme changed, so the colors did. */
  refresh(): void {
    this.clear();
    this.schedule();
  }

  dispose(): void {
    this.disposed = true;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    for (const item of this.undo) item.dispose();
    this.clear();
  }

  private compile(): void {
    this.compiled = compileHighlights(this.rules);
    this.spans.clear();
    this.refresh();
  }

  private clear(): void {
    for (const item of this.drawn) this.remove(item);
    this.drawn = [];
  }

  private remove(item: Drawn): void {
    for (const decoration of item.decorations) decoration.dispose();
    for (const marker of item.wrapped) marker.dispose();
    item.marker.dispose();
  }

  private schedule(): void {
    if (this.frame !== null || this.disposed) return;
    if (!this.compiled.length && !this.drawn.length) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.scan();
    });
  }

  /** The line's matches, kept for text already seen. */
  private match(text: string): HighlightSpan[] {
    let spans = this.spans.get(text);
    if (spans) return spans;
    spans = highlightSpans(text, this.compiled);
    this.spans.set(text, spans);
    if (this.spans.size > CACHE_SIZE) {
      this.spans.delete(this.spans.keys().next().value!);
    }
    return spans;
  }

  private scan(): void {
    const buffer = this.term.buffer.active;
    const { rows } = this.term;
    const last = Math.min(buffer.length - 1, buffer.viewportY + rows - 1);
    let row = buffer.viewportY;
    for (
      let i = 0;
      i < MAX_WRAPPED_ROWS && row > 0 && buffer.getLine(row)?.isWrapped;
      i++
    ) {
      row--;
    }

    const old = new Map(this.drawn.map((item) => [item.marker.line, item]));
    const next: Drawn[] = [];
    const started = performance.now();
    let unfinished = false;
    while (row <= last) {
      const first = row;
      let text = buffer.getLine(row)?.translateToString(false) ?? "";
      for (
        row++;
        row - first < MAX_WRAPPED_ROWS &&
        text.length < MAX_HIGHLIGHT_LINE &&
        buffer.getLine(row)?.isWrapped;
        row++
      ) {
        text += buffer.getLine(row)!.translateToString(false);
      }

      const kept = old.get(first);
      if (performance.now() - started > FRAME_BUDGET_MS) {
        unfinished = true;
        if (kept) {
          old.delete(first);
          next.push(kept);
        }
        continue;
      }
      const spans = this.match(text);
      if (!spans.length) continue;
      const segments = this.segments(first, row, spans);
      const key = segments
        .map((s) => `${s.row - first}:${s.x}:${s.width}:${s.color}`)
        .join(" ");
      if (kept && kept.key === key) {
        old.delete(first);
        next.push(kept);
        continue;
      }
      next.push(...this.draw(first, segments, key));
    }
    for (const item of old.values()) this.remove(item);
    this.drawn = next;
    if (unfinished) this.schedule();
  }

  /** Character ranges of a wrapped line as cells on its rows. */
  private segments(
    first: number,
    end: number,
    spans: HighlightSpan[],
  ): Segment[] {
    const buffer = this.term.buffer.active;
    // Where each character of the joined text sits; wide characters take two
    // cells and some take two characters.
    const at: Array<{ row: number; x: number; width: number }> = [];
    const cell = buffer.getNullCell();
    for (let row = first; row < end; row++) {
      const line = buffer.getLine(row);
      if (!line) break;
      for (let x = 0; x < line.length; x++) {
        line.getCell(x, cell);
        const width = cell.getWidth();
        if (width === 0) continue;
        const chars = cell.getChars().length || 1;
        for (let i = 0; i < chars; i++) at.push({ row, x, width });
      }
    }
    const theme = this.term.options.theme ?? {};
    const segments: Segment[] = [];
    for (const span of spans) {
      const color = theme[span.color];
      if (!color || !HEX.test(color)) continue;
      let open: Segment | null = null;
      for (let i = span.start; i < span.end && i < at.length; i++) {
        const { row, x, width } = at[i];
        if (open && open.row === row) {
          open.width = x + width - open.x;
        } else {
          open = { row, x, width, color };
          segments.push(open);
        }
      }
    }
    return segments;
  }

  /** One entry per line start, holding the marks of all its rows. */
  private draw(first: number, segments: Segment[], key: string): Drawn[] {
    const buffer = this.term.buffer.active;
    const cursor = buffer.baseY + buffer.cursorY;
    const marker = this.term.registerMarker(first - cursor);
    if (!marker) return [];
    const markers = new Map<number, IMarker>([[first, marker]]);
    const decorations: IDecoration[] = [];
    for (const segment of segments) {
      let at = markers.get(segment.row);
      if (!at) {
        at = this.term.registerMarker(segment.row - cursor);
        if (!at) continue;
        markers.set(segment.row, at);
      }
      const decoration = this.term.registerDecoration({
        marker: at,
        x: segment.x,
        width: segment.width,
        foregroundColor: segment.color,
      });
      if (decoration) decorations.push(decoration);
    }
    markers.delete(first);
    return [{ marker, wrapped: [...markers.values()], key, decorations }];
  }
}
