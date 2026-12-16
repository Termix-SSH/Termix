import { parseServerTime } from "@/lib/server-time";

export function formatTimestamp(
  ts: string,
  rangeMs: number,
  locale?: string,
  hourCycle?: "h12" | "h23",
): string {
  const d = parseServerTime(ts);
  const time: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle,
  };
  // A live chart covers a minute or two, so minutes alone would repeat.
  if (rangeMs <= 10 * 60 * 1000) {
    return d.toLocaleTimeString(locale, {
      ...time,
      second: "2-digit",
    });
  }
  if (rangeMs <= 25 * 60 * 60 * 1000) {
    return d.toLocaleTimeString(locale, time);
  }
  return (
    d.toLocaleDateString(locale, { month: "short", day: "numeric" }) +
    " " +
    d.toLocaleTimeString(locale, time)
  );
}

// Rough width of a 10px label, used to keep x labels apart.
const CHAR_W = 6.2;
const LABEL_GAP = 12;

/**
 * Picks which timestamps get an x label. The count follows the chart width and
 * label length, and a label that would touch its neighbour is dropped.
 * `positions` (0 to 1 per point) places points by time; without it they are
 * spread evenly.
 */
export function pickXTicks(
  timestamps: string[],
  rangeMs: number,
  chartW: number,
  format = formatTimestamp,
  positions?: number[],
): number[] {
  const n = timestamps.length;
  if (n < 2 || chartW <= 0) return [];
  const at = (i: number) =>
    positions?.length === n ? positions[i] : i / (n - 1);
  const nearest = (fraction: number) => {
    let best = 0;
    for (let i = 1; i < n; i++)
      if (Math.abs(at(i) - fraction) < Math.abs(at(best) - fraction)) best = i;
    return best;
  };
  const labelW = (i: number) => format(timestamps[i], rangeMs).length * CHAR_W;
  const widest = Math.max(labelW(0), labelW(n - 1));
  const fit = Math.floor((chartW + LABEL_GAP) / (widest + LABEL_GAP));
  const count = Math.max(1, Math.min(5, n, fit));
  const candidates =
    count === 1
      ? [n - 1]
      : Array.from({ length: count }, (_, k) => nearest(k / (count - 1)));

  // Box of a label as drawn: first is start anchored, last end, others middle.
  const box = (i: number): [number, number] => {
    const x = at(i) * chartW;
    const w = labelW(i);
    if (i === 0) return [x, x + w];
    if (i === n - 1) return [x - w, x];
    return [x - w / 2, x + w / 2];
  };

  const clashes = (a: number | undefined, b: number) =>
    a !== undefined && box(a)[1] + LABEL_GAP > box(b)[0];
  const placed: number[] = [];
  for (const i of [...new Set(candidates)].sort((a, b) => a - b)) {
    // The newest time stays visible on a live chart, older labels make room.
    if (i === n - 1) {
      while (placed.length && clashes(placed[placed.length - 1], i)) {
        placed.pop();
      }
    } else if (clashes(placed[placed.length - 1], i)) {
      continue;
    }
    placed.push(i);
  }
  return placed;
}
