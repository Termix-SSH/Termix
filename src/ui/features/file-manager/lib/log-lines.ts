/** What a followed file keeps in the browser. */
export const MAX_LINES = 5000;
export const MAX_LINE_LENGTH = 4000;

export interface LogLine {
  /** Grows forever, so rows keep their identity when old ones go. */
  id: number;
  text: string;
  /** A notice from Files, not a line of the file. */
  marker?: "reset" | "skipped";
}

export interface LogBuffer {
  lines: LogLine[];
  nextId: number;
  /** The last line has not ended yet. */
  open: boolean;
}

export const emptyLog = (): LogBuffer => ({
  lines: [],
  nextId: 0,
  open: false,
});

// Color and cursor codes that terminals read and a browser would show raw.
const ANSI =
  // eslint-disable-next-line no-control-regex
  /\u001b(\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(\u0007|\u001b\\)|[@-_])/g;

const clean = (text: string) =>
  text.replace(ANSI, "").replace(/\r$/, "").slice(0, MAX_LINE_LENGTH);

/** Adds a piece of the file. It may end or start in the middle of a line. */
export function appendText(log: LogBuffer, data: string): LogBuffer {
  if (!data) return log;
  const parts = data.split("\n");
  const ended = data.endsWith("\n");
  if (ended) parts.pop();
  const lines = [...log.lines];
  let nextId = log.nextId;
  let index = 0;
  const last = lines[lines.length - 1];
  if (log.open && last) {
    lines[lines.length - 1] = {
      ...last,
      text: clean(last.text + parts[0]),
    };
    index = 1;
  }
  // Only the newest lines of a big piece can stay.
  const skip = Math.max(index, parts.length - MAX_LINES);
  for (const part of parts.slice(skip)) {
    lines.push({ id: nextId++, text: clean(part) });
  }
  return { lines: trim(lines), nextId, open: !ended };
}

export function appendMarker(
  log: LogBuffer,
  marker: "reset" | "skipped",
): LogBuffer {
  return {
    lines: trim([...log.lines, { id: log.nextId, text: "", marker }]),
    nextId: log.nextId + 1,
    open: false,
  };
}

function trim(lines: LogLine[]): LogLine[] {
  return lines.length > MAX_LINES ? lines.slice(-MAX_LINES) : lines;
}

/** Cuts a line into plain and matching parts, ignoring case. */
export function highlightParts(
  text: string,
  filter: string,
): { text: string; hit: boolean }[] {
  if (!filter) return [{ text, hit: false }];
  const wanted = filter.toLowerCase();
  const low = text.toLowerCase();
  const parts: { text: string; hit: boolean }[] = [];
  let from = 0;
  for (;;) {
    const at = low.indexOf(wanted, from);
    if (at < 0) break;
    if (at > from) parts.push({ text: text.slice(from, at), hit: false });
    parts.push({ text: text.slice(at, at + wanted.length), hit: true });
    from = at + wanted.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), hit: false });
  return parts;
}

export function matchingLines(lines: LogLine[], filter: string): LogLine[] {
  if (!filter) return lines;
  const wanted = filter.toLowerCase();
  return lines.filter(
    (line) => line.marker || line.text.toLowerCase().includes(wanted),
  );
}
