/**
 * Keeps labels at least `gap` apart and inside 0 to `height`, moving them as
 * little as it can from where they want to be.
 */

import { parseServerTime } from "@/lib/server-time";

export const TOP_PAD = 6;

export function valToY(
  v: number,
  drawH: number,
  domain: [number, number],
): number {
  const [lo, hi] = domain;
  const range = hi === lo ? 1 : hi - lo;
  return (
    TOP_PAD + drawH - ((Math.min(hi, Math.max(lo, v)) - lo) / range) * drawH
  );
}

export function spreadLabels(
  wanted: number[],
  gap: number,
  height: number,
): number[] {
  const order = wanted.map((_, i) => i).sort((a, b) => wanted[a] - wanted[b]);
  const out = [...wanted];
  let floor = 0;
  for (const i of order) {
    out[i] = Math.max(wanted[i], floor);
    floor = out[i] + gap;
  }
  let ceiling = height;
  for (const i of [...order].reverse()) {
    out[i] = Math.min(out[i], ceiling);
    ceiling = out[i] - gap;
  }
  return out;
}

/**
 * Heights for the labels at the line ends. Only labels close enough across
 * the chart to run into each other push each other apart.
 */
export function placeEndLabels(
  ends: Array<{ x: number; y: number }>,
  width: number,
  height: number,
): number[] {
  const order = ends.map((_, i) => i).sort((a, b) => ends[a].x - ends[b].x);
  const out = ends.map((end) => end.y);
  let group: number[] = [];
  const flush = () => {
    spreadLabels(
      group.map((i) => ends[i].y),
      END_LABEL_H,
      height,
    ).forEach((y, at) => (out[group[at]] = y));
    group = [];
  };
  for (const i of order) {
    if (group.length && ends[i].x - ends[group[group.length - 1]].x >= width)
      flush();
    group.push(i);
  }
  flush();
  return out;
}

/**
 * Where each point sits across the chart, 0 to 1, by its time. Points
 * without a usable time fall back to even spacing.
 */
export function pointPositions(timestamps: string[], count: number): number[] {
  const even = () =>
    Array.from({ length: count }, (_, i) => i / Math.max(1, count - 1));
  if (timestamps.length !== count || count < 2) return even();
  const times = timestamps.map((ts) => parseServerTime(ts).getTime());
  const first = times[0];
  const span = times[count - 1] - first;
  if (!(span > 0) || times.some((time) => !Number.isFinite(time)))
    return even();
  return times.map((time) => (time - first) / span);
}

/**
 * Indexes where a new line starts because samples stopped for a while:
 * a step over three times the usual one shows as a gap, not a straight line.
 */
export function gapStarts(positions: number[]): Set<number> {
  const steps = positions
    .slice(1)
    .map((x, i) => x - positions[i])
    .filter((step) => step > 0)
    .sort((a, b) => a - b);
  const gaps = new Set<number>();
  if (steps.length < 3) return gaps;
  const usual = steps[Math.floor(steps.length / 2)];
  for (let i = 1; i < positions.length; i++)
    if (positions[i] - positions[i - 1] > usual * 3) gaps.add(i);
  return gaps;
}

export function buildLinePath(
  data: Array<number | null>,
  w: number,
  drawH: number,
  domain: [number, number],
  positions = pointPositions([], data.length),
  gaps: Set<number> = new Set(),
): string {
  const parts: string[] = [];
  let inSeg = false;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (v == null) {
      inSeg = false;
      continue;
    }
    if (gaps.has(i)) inSeg = false;
    const x = (positions[i] ?? 0) * w;
    const y = valToY(v, drawH, domain);
    parts.push(
      inSeg
        ? `L${x.toFixed(1)},${y.toFixed(1)}`
        : `M${x.toFixed(1)},${y.toFixed(1)}`,
    );
    inSeg = true;
    const next = i + 1;
    // A sample with nothing on either side still shows, as a dot.
    if (
      parts[parts.length - 1].startsWith("M") &&
      (data[next] == null || gaps.has(next))
    )
      parts.push("h0");
  }
  return parts.join(" ");
}

export const END_LABEL_H = 14;
