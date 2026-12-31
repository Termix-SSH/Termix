import type {
  IBuffer,
  IBufferCell,
  IBufferRange,
  IDisposable,
  ILink,
  ILinkProvider,
  ITerminalAddon,
  Terminal,
} from "@xterm/xterm";
import {
  BOX_BORDER_CHARS,
  findFirstNonSpaceIdx,
  findPaneLeftBorder,
  findPaneRightBorder,
  hasTrailingTextInPane,
  readBufferRow,
  sliceRowInPane,
  type PaneSlice,
  type RowData,
} from "./terminal-link-rows";

const MAX_WRAP_LINES = 16;
const MAX_URL_CHARS = 2048;
const MIN_WORD_WRAP_WIDTH = 72;

// Matches @xterm/addon-web-links URL grammar while excluding box-drawing
// characters (U+2500..U+257F) so links never swallow tmux split dividers.
const FINAL_URL_RE =
  /^(?:https?):\/\/[^\s"'!*(){}|\\^<>`\u2500-\u257f]*[^\s"':,.!?{}|\\^~[\]`()<>\u2500-\u257f]/i;

// Unstripped span used while stitching lines so a wrap right after ".", ":",
// "?", or "," is not lost before the continuation row is joined.
const RAW_URL_START_RE = /(?:https?):\/\/[^\s"'!*(){}|\\^<>`\u2500-\u257f]+/gi;

const CONT_TOKEN_RE = /^[^\s"'!*(){}|\\^<>`\u2500-\u257f]+/;
const SCHEME_PREFIX_RE = /^(?:https?):\/\//i;
const UNAMBIGUOUS_BREAK_RE = /(?::\/\/|[?&=%])$/;
const WORD_WRAP_BREAK_RE = /[-/_.+:,#~;?&=%]$/;
const URL_SYNTAX_CHAR_RE = /[&=?%/_-]/;
const PLAIN_CAPITALIZED_WORD_RE = /^[A-Z][a-z]+[.,;:!?]?$/;

export interface TerminalLinksOptions {
  hover?: (event: MouseEvent, text: string, location: IBufferRange) => void;
  leave?: (event: MouseEvent, text: string) => void;
}

export type TerminalLinkHandler = (event: MouseEvent, uri: string) => void;

interface TextSegment {
  row: RowData;
  startIdx: number;
  endIdx: number;
  text: string;
}

interface StitchContext {
  cols: number;
  paneLeftBorderCol: number;
  paneRightBorderCol: number;
  lineIndentCol: number;
  urlStartCol: number;
}

interface StitchedCandidate {
  segments: TextSegment[];
  rawText: string;
  boundedByPane: boolean;
}

function isValidUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    const origin =
      parsed.password && parsed.username
        ? `${parsed.protocol}//${parsed.username}:${parsed.password}@${parsed.host}`
        : parsed.username
          ? `${parsed.protocol}//${parsed.username}@${parsed.host}`
          : `${parsed.protocol}//${parsed.host}`;
    return candidate.toLocaleLowerCase().startsWith(origin.toLocaleLowerCase());
  } catch {
    return false;
  }
}

function matchesContinuationIndent(
  nextIndentCol: number,
  ctx: StitchContext,
): boolean {
  if (
    nextIndentCol === ctx.lineIndentCol ||
    nextIndentCol === ctx.urlStartCol
  ) {
    return true;
  }
  return ctx.paneLeftBorderCol === -1 && nextIndentCol === 0;
}

function shouldJoinNextRow(
  prevSeg: TextSegment,
  nextRow: RowData,
  slice: PaneSlice,
  contToken: string,
  ctx: StitchContext,
): boolean {
  if (SCHEME_PREFIX_RE.test(slice.trimmed)) return false;

  const hasSpaces = /\s/.test(slice.trimmed);
  if (hasSpaces && contToken === "-") return false;

  // 1. Native xterm soft-wrap (outside tmux / full-screen TUIs).
  if (
    nextRow.isWrapped &&
    ctx.paneLeftBorderCol === -1 &&
    slice.firstNonSpaceCol === 0
  ) {
    return true;
  }

  if (!matchesContinuationIndent(slice.firstNonSpaceCol, ctx)) return false;

  const prevEndCol = prevSeg.row.colEnds[prevSeg.endIdx - 1];

  // 2. Hard character wrap at the terminal or pane right edge (e.g. tmux).
  if (prevEndCol >= ctx.paneRightBorderCol - 1) return true;

  // Boxed TUI frame with 1-2 cells of right padding inside the border.
  if (
    !hasSpaces &&
    ctx.paneRightBorderCol < ctx.cols &&
    prevEndCol >= ctx.paneRightBorderCol - 3
  ) {
    return true;
  }

  // 3. TUI word-wrap (broke before the right edge). Require a single unbroken
  // token on the continuation line so prose below a URL is never glued onto it.
  if (hasSpaces) return false;
  if (
    slice.firstNonSpaceCol !== ctx.lineIndentCol &&
    slice.firstNonSpaceCol !== ctx.urlStartCol
  ) {
    return false;
  }

  if (UNAMBIGUOUS_BREAK_RE.test(prevSeg.text)) return true;
  if (PLAIN_CAPITALIZED_WORD_RE.test(slice.trimmed)) return false;

  const wrapTarget = Math.min(ctx.paneRightBorderCol, MIN_WORD_WRAP_WIDTH);
  const looksLikeUrlFragment =
    contToken.length >= 12 || URL_SYNTAX_CHAR_RE.test(contToken);
  if (
    WORD_WRAP_BREAK_RE.test(prevSeg.text) &&
    looksLikeUrlFragment &&
    prevEndCol + 1 + contToken.length >= wrapTarget
  ) {
    return true;
  }

  // Fixed-width TUI container wrapping mid-token without a delimiter.
  const prevWidth = prevEndCol - ctx.lineIndentCol + 1;
  return prevWidth >= MIN_WORD_WRAP_WIDTH - 4 && looksLikeUrlFragment;
}

function stitchFromMatch(
  buffer: IBuffer,
  cols: number,
  cell: IBufferCell,
  cache: Map<number, RowData | null>,
  row0: RowData,
  matchStart: number,
  matchEnd: number,
): StitchedCandidate {
  const firstSeg: TextSegment = {
    row: row0,
    startIdx: matchStart,
    endIdx: matchEnd,
    text: row0.text.slice(matchStart, matchEnd),
  };
  const segments: TextSegment[] = [firstSeg];
  let rawText = firstSeg.text;

  const paneLeftBorderCol = findPaneLeftBorder(row0, matchStart);
  const paneRightBorderCol = findPaneRightBorder(row0, matchEnd, cols);
  const boundedByPane = paneLeftBorderCol >= 0 || paneRightBorderCol < cols;

  if (hasTrailingTextInPane(row0, matchEnd, paneRightBorderCol)) {
    return { segments, rawText, boundedByPane };
  }

  const paneStartIdx =
    paneLeftBorderCol >= 0 ? row0.colStarts.indexOf(paneLeftBorderCol) + 1 : 0;
  const firstContentIdx = findFirstNonSpaceIdx(row0, paneStartIdx, matchEnd);
  const ctx: StitchContext = {
    cols,
    paneLeftBorderCol,
    paneRightBorderCol,
    lineIndentCol:
      firstContentIdx >= 0
        ? row0.colStarts[firstContentIdx]
        : row0.colStarts[matchStart],
    urlStartCol: row0.colStarts[matchStart],
  };

  for (
    let step = 1;
    step < MAX_WRAP_LINES && rawText.length < MAX_URL_CHARS;
    step++
  ) {
    const nextRow = readBufferRow(buffer, row0.rowIndex + step, cell, cache);
    if (!nextRow || nextRow.text.length === 0) break;

    const slice = sliceRowInPane(
      nextRow,
      ctx.paneLeftBorderCol,
      ctx.paneRightBorderCol,
    );
    if (!slice) break;

    const contMatch = CONT_TOKEN_RE.exec(slice.trimmed);
    if (!contMatch) break;
    const contToken = contMatch[0];

    const prevSeg = segments[segments.length - 1];
    if (!shouldJoinNextRow(prevSeg, nextRow, slice, contToken, ctx)) break;

    const segStart = slice.firstNonSpaceIdx;
    const segEnd = segStart + contToken.length;
    segments.push({
      row: nextRow,
      startIdx: segStart,
      endIdx: segEnd,
      text: contToken,
    });
    rawText += contToken;

    if (hasTrailingTextInPane(nextRow, segEnd, ctx.paneRightBorderCol)) break;
  }

  return { segments, rawText, boundedByPane };
}

function buildRangeForLength(
  segments: TextSegment[],
  length: number,
  targetRowIndex?: number,
): IBufferRange | null {
  if (length <= 0 || segments.length === 0) return null;

  // When a multi-line URL sits inside a tmux split pane or bordered box,
  // scoping the highlight range to the hovered row prevents xterm.js from
  // drawing across the vertical divider or discarding an adjacent pane's link
  // via _removeIntersectingLinks.
  if (targetRowIndex !== undefined && segments.length > 1) {
    let remaining = length;
    for (const seg of segments) {
      const segLen = Math.min(remaining, seg.text.length);
      if (segLen <= 0) return null;
      if (seg.row.rowIndex === targetRowIndex) {
        return {
          start: {
            x: seg.row.colStarts[seg.startIdx] + 1,
            y: seg.row.rowIndex + 1,
          },
          end: {
            x: seg.row.colEnds[seg.startIdx + segLen - 1] + 1,
            y: seg.row.rowIndex + 1,
          },
        };
      }
      remaining -= seg.text.length;
    }
    return null;
  }

  const first = segments[0];
  const start = {
    x: first.row.colStarts[first.startIdx] + 1,
    y: first.row.rowIndex + 1,
  };

  let remaining = length;
  for (const seg of segments) {
    if (remaining <= seg.text.length) {
      const lastCharIdx = seg.startIdx + remaining - 1;
      return {
        start,
        end: {
          x: seg.row.colEnds[lastCharIdx] + 1,
          y: seg.row.rowIndex + 1,
        },
      };
    }
    remaining -= seg.text.length;
  }

  return null;
}

function findWindowStart(
  buffer: IBuffer,
  rowIndex: number,
  cell: IBufferCell,
  cache: Map<number, RowData | null>,
): number {
  let start = rowIndex;
  const minStart = Math.max(0, rowIndex - MAX_WRAP_LINES + 1);

  while (start > minStart) {
    const cur = readBufferRow(buffer, start, cell, cache);
    const prev = readBufferRow(buffer, start - 1, cell, cache);
    if (!cur || !prev || cur.text.length === 0 || prev.text.length === 0) break;

    if (cur.isWrapped) {
      start--;
      continue;
    }

    // Inside a split pane or box frame, another pane on the left may start with
    // a separate URL, so keep scanning back within the window until a blank row.
    const hasBorder = Array.from(cur.text).some((ch) =>
      BOX_BORDER_CHARS.has(ch),
    );
    if (!hasBorder) {
      const curTrimmed = cur.text.trimStart();
      if (curTrimmed.length === 0 || SCHEME_PREFIX_RE.test(curTrimmed)) break;
      if (!CONT_TOKEN_RE.test(curTrimmed)) break;
    }

    start--;
  }

  return start;
}

function isIndexConsumed(
  spans: Map<number, Array<[number, number]>>,
  rowIndex: number,
  idx: number,
): boolean {
  const list = spans.get(rowIndex);
  return list ? list.some(([start, end]) => idx >= start && idx < end) : false;
}

function recordConsumedSpan(
  spans: Map<number, Array<[number, number]>>,
  rowIndex: number,
  startIdx: number,
  endIdx: number,
): void {
  const list = spans.get(rowIndex);
  if (list) list.push([startIdx, endIdx]);
  else spans.set(rowIndex, [[startIdx, endIdx]]);
}

export function computeTerminalLinks(
  terminal: Terminal,
  bufferLineNumber: number,
  handler: TerminalLinkHandler,
  options: TerminalLinksOptions = {},
): ILink[] {
  const buffer = terminal.buffer.active;
  const rowIndex = bufferLineNumber - 1;
  const cell = buffer.getNullCell();
  const cache = new Map<number, RowData | null>();

  const targetRow = readBufferRow(buffer, rowIndex, cell, cache);
  if (!targetRow || targetRow.text.length === 0) return [];

  const windowStart = findWindowStart(buffer, rowIndex, cell, cache);
  const consumedSpans = new Map<number, Array<[number, number]>>();
  const links: ILink[] = [];

  for (let r = windowStart; r <= rowIndex; r++) {
    const row = readBufferRow(buffer, r, cell, cache);
    if (!row || row.text.length === 0) continue;

    RAW_URL_START_RE.lastIndex = 0;

    let match: RegExpExecArray | null;
    while ((match = RAW_URL_START_RE.exec(row.text)) !== null) {
      if (isIndexConsumed(consumedSpans, r, match.index)) continue;

      const candidate = stitchFromMatch(
        buffer,
        terminal.cols,
        cell,
        cache,
        row,
        match.index,
        match.index + match[0].length,
      );

      const finalMatch = FINAL_URL_RE.exec(candidate.rawText);
      if (!finalMatch) continue;

      const url = finalMatch[0];
      if (!isValidUrl(url)) continue;

      for (const seg of candidate.segments) {
        recordConsumedSpan(
          consumedSpans,
          seg.row.rowIndex,
          seg.startIdx,
          seg.endIdx,
        );
      }

      const range = buildRangeForLength(
        candidate.segments,
        url.length,
        candidate.boundedByPane ? rowIndex : undefined,
      );
      if (!range) continue;

      if (
        range.start.y <= bufferLineNumber &&
        bufferLineNumber <= range.end.y
      ) {
        const link: ILink = { range, text: url, activate: handler };
        if (options.leave) link.leave = options.leave;
        if (options.hover) {
          const hover = options.hover;
          link.hover = (event, text) => hover(event, text, range);
        }
        links.push(link);
      }
    }
  }

  return links;
}

class MultiLineLinkProvider implements ILinkProvider {
  constructor(
    private readonly terminal: Terminal,
    private readonly handler: TerminalLinkHandler,
    private readonly options: TerminalLinksOptions = {},
  ) {}

  provideLinks(
    bufferLineNumber: number,
    callback: (links: ILink[] | undefined) => void,
  ): void {
    callback(
      computeTerminalLinks(
        this.terminal,
        bufferLineNumber,
        this.handler,
        this.options,
      ),
    );
  }
}

export class MultiLineWebLinksAddon implements ITerminalAddon {
  private linkProvider: IDisposable | undefined;

  constructor(
    private readonly handler: TerminalLinkHandler,
    private readonly options: TerminalLinksOptions = {},
  ) {}

  activate(terminal: Terminal): void {
    this.linkProvider = terminal.registerLinkProvider(
      new MultiLineLinkProvider(terminal, this.handler, this.options),
    );
  }

  dispose(): void {
    this.linkProvider?.dispose();
    this.linkProvider = undefined;
  }
}
