import type { IBuffer, IBufferCell } from "@xterm/xterm";

// Box-drawing vertical borders used by tmux splits and TUI frames.
export const BOX_BORDER_CHARS = new Set(["│", "┃", "║"]);

export interface RowData {
  rowIndex: number;
  isWrapped: boolean;
  text: string;
  colStarts: number[];
  colEnds: number[];
}

export interface PaneSlice {
  text: string;
  startIdx: number;
  endIdx: number;
  firstNonSpaceIdx: number;
  firstNonSpaceCol: number;
  trimmed: string;
}

export function readBufferRow(
  buffer: IBuffer,
  rowIndex: number,
  cell: IBufferCell,
  cache: Map<number, RowData | null>,
): RowData | null {
  if (rowIndex < 0) return null;
  if (cache.has(rowIndex)) return cache.get(rowIndex) ?? null;

  const line = buffer.getLine(rowIndex);
  if (!line) {
    cache.set(rowIndex, null);
    return null;
  }

  let text = "";
  const colStarts: number[] = [];
  const colEnds: number[] = [];

  for (let col = 0; col < line.length; col++) {
    const c = line.getCell(col, cell);
    if (!c) continue;
    const width = c.getWidth();
    if (width === 0) continue;
    const chars = c.getChars() || " ";
    text += chars;
    for (let i = 0; i < chars.length; i++) {
      colStarts.push(col);
      colEnds.push(col + width - 1);
    }
  }

  let end = text.length;
  while (end > 0 && text[end - 1] === " ") end--;

  const data: RowData = {
    rowIndex,
    isWrapped: line.isWrapped,
    text: text.slice(0, end),
    colStarts: colStarts.slice(0, end),
    colEnds: colEnds.slice(0, end),
  };
  cache.set(rowIndex, data);
  return data;
}

export function findPaneLeftBorder(row: RowData, beforeIdx: number): number {
  for (let i = beforeIdx - 1; i >= 0; i--) {
    if (BOX_BORDER_CHARS.has(row.text[i])) return row.colStarts[i];
  }
  return -1;
}

export function findPaneRightBorder(
  row: RowData,
  fromIdx: number,
  cols: number,
): number {
  for (let i = fromIdx; i < row.text.length; i++) {
    if (BOX_BORDER_CHARS.has(row.text[i])) return row.colStarts[i];
  }
  return cols;
}

export function findFirstNonSpaceIdx(
  row: RowData,
  fromIdx: number,
  toIdx: number,
): number {
  for (let i = fromIdx; i < toIdx; i++) {
    if (row.text[i] !== " ") return i;
  }
  return -1;
}

export function sliceRowInPane(
  row: RowData,
  paneLeftBorderCol: number,
  paneRightBorderCol: number,
): PaneSlice | null {
  let startIdx = 0;
  if (paneLeftBorderCol >= 0) {
    let foundBorder = false;
    for (let i = 0; i < row.text.length; i++) {
      if (
        row.colStarts[i] === paneLeftBorderCol &&
        BOX_BORDER_CHARS.has(row.text[i])
      ) {
        startIdx = i + 1;
        foundBorder = true;
        break;
      }
      if (row.colStarts[i] > paneLeftBorderCol) break;
    }
    if (!foundBorder) return null;
  }

  let endIdx = row.text.length;
  for (let i = startIdx; i < row.text.length; i++) {
    if (
      row.colStarts[i] >= paneRightBorderCol ||
      BOX_BORDER_CHARS.has(row.text[i])
    ) {
      endIdx = i;
      break;
    }
  }

  while (endIdx > startIdx && row.text[endIdx - 1] === " ") endIdx--;
  const firstNonSpaceIdx = findFirstNonSpaceIdx(row, startIdx, endIdx);
  if (firstNonSpaceIdx === -1) return null;

  return {
    text: row.text.slice(startIdx, endIdx),
    startIdx,
    endIdx,
    firstNonSpaceIdx,
    firstNonSpaceCol: row.colStarts[firstNonSpaceIdx],
    trimmed: row.text.slice(firstNonSpaceIdx, endIdx),
  };
}

export function hasTrailingTextInPane(
  row: RowData,
  afterIdx: number,
  paneRightBorderCol: number,
): boolean {
  for (let i = afterIdx; i < row.text.length; i++) {
    if (row.colStarts[i] >= paneRightBorderCol) return false;
    if (BOX_BORDER_CHARS.has(row.text[i])) return false;
    if (row.text[i] !== " ") return true;
  }
  return false;
}
