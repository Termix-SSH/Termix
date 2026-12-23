/**
 * Online history math, shared by the server and the UI. Only changes are
 * stored, so a state lasts until the next one.
 */

export type StoredState = "online" | "offline" | "paused" | "off" | "flapping";

export type SegmentState = StoredState | "maintenance";

export interface HistoryChange {
  /** Epoch milliseconds. */
  at: number;
  state: StoredState;
  /** Flapping only: the share of the time the host was down, 0 to 1. */
  down?: number | null;
}

export interface HistorySegment {
  from: number;
  to: number;
  state: SegmentState;
  down?: number;
}

export interface TimeWindow {
  from: number;
  to: number;
}

export interface Availability {
  upMs: number;
  downMs: number;
  /** Null when nothing was measured. */
  percent: number | null;
}

export interface Outage {
  from: number;
  /** Null while the host is still down. */
  to: number | null;
  /** Time down, without pauses and maintenance in between. */
  ms: number;
  unstable: boolean;
}

export interface HostHistory {
  from: number;
  to: number;
  keptDays: number;
  segments: HistorySegment[];
  outages: Outage[];
  percent: Record<"7" | "30" | "90", number | null>;
}

export const DAY_MS = 86_400_000;

/**
 * The stretches between `from` and `to`. Changes are sorted by time; the last
 * one before `from` sets the state at the start. Time before the first change
 * is left out.
 */
export function buildSegments(
  changes: HistoryChange[],
  from: number,
  to: number,
): HistorySegment[] {
  const out: HistorySegment[] = [];
  for (let i = 0; i < changes.length; i++) {
    const change = changes[i];
    const start = Math.max(change.at, from);
    const end = Math.min(changes[i + 1]?.at ?? to, to);
    if (end <= start) continue;
    const segment: HistorySegment = {
      from: start,
      to: end,
      state: change.state,
    };
    if (change.state === "flapping") {
      segment.down = Math.min(1, Math.max(0, change.down ?? 0));
    }
    out.push(segment);
  }
  return out;
}

/** Marks the parts covered by a maintenance window, which never count. */
export function applyWindows(
  segments: HistorySegment[],
  windows: TimeWindow[],
): HistorySegment[] {
  let out = segments;
  for (const window of windows) {
    const next: HistorySegment[] = [];
    for (const segment of out) {
      const from = Math.max(segment.from, window.from);
      const to = Math.min(segment.to, window.to);
      if (to <= from) {
        next.push(segment);
        continue;
      }
      if (segment.from < from) next.push({ ...segment, to: from });
      next.push({ from, to, state: "maintenance" });
      if (to < segment.to) next.push({ ...segment, from: to });
    }
    out = next;
  }
  return out;
}

/** Up and down time between `from` and `to`. Everything else is left out. */
export function availability(
  segments: HistorySegment[],
  from: number,
  to: number,
): Availability {
  let upMs = 0;
  let downMs = 0;
  for (const segment of segments) {
    const ms = Math.min(segment.to, to) - Math.max(segment.from, from);
    if (ms <= 0) continue;
    if (segment.state === "online") upMs += ms;
    else if (segment.state === "offline") downMs += ms;
    else if (segment.state === "flapping") {
      downMs += ms * (segment.down ?? 0);
      upMs += ms * (1 - (segment.down ?? 0));
    }
  }
  const total = upMs + downMs;
  return { upMs, downMs, percent: total > 0 ? (upMs / total) * 100 : null };
}

/**
 * Outages, newest first. One that was interrupted by a pause or by Termix
 * being off counts once.
 */
export function outages(segments: HistorySegment[]): Outage[] {
  const out: Outage[] = [];
  let open: Outage | null = null;
  let end = 0;
  const close = () => {
    if (open) out.push({ ...open, to: end });
    open = null;
  };
  for (const segment of segments) {
    const ms = segment.to - segment.from;
    if (segment.state === "offline" || segment.state === "flapping") {
      const unstable = segment.state === "flapping";
      if (open && open.unstable !== unstable) close();
      open ??= { from: segment.from, to: null, ms: 0, unstable };
      open.ms += unstable ? ms * (segment.down ?? 0) : ms;
      end = segment.to;
    } else if (segment.state === "online") {
      close();
    }
  }
  if (open) {
    const last = segments[segments.length - 1];
    const ongoing = last.state !== "online" && last.to === end;
    out.push({ ...(open as Outage), to: ongoing ? null : end });
  }
  return out.reverse();
}

export interface DayBar extends Availability {
  /** Local midnight that starts the day. */
  start: number;
  /** Time in a maintenance window. */
  maintenanceMs: number;
}

/**
 * One entry per calendar day in the viewer's time zone, oldest first. Days
 * with a clock change are 23 or 25 hours long.
 */
export function dayBars(
  segments: HistorySegment[],
  days: number,
  now: number,
): DayBar[] {
  const today = new Date(now);
  const midnight = (back: number) =>
    new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - back,
    ).getTime();
  return Array.from({ length: days }, (_, i) => {
    const start = midnight(days - 1 - i);
    const end = Math.min(midnight(days - 2 - i), now);
    let maintenanceMs = 0;
    for (const segment of segments) {
      if (segment.state !== "maintenance") continue;
      maintenanceMs += Math.max(
        0,
        Math.min(segment.to, end) - Math.max(segment.from, start),
      );
    }
    return { start, maintenanceMs, ...availability(segments, start, end) };
  });
}

/** Two decimals, rounded down so a short outage never reads as 100%. */
export function formatPercent(percent: number | null): string {
  if (percent === null) return "-";
  const floored = Math.floor(percent * 100 + 1e-7) / 100;
  return `${floored === 100 ? 100 : floored.toFixed(2)}%`;
}
