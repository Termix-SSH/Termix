import { screenTooLarge } from "../limits.js";

/** One monitor in the session's own pixels. The primary one sits at 0, 0. */
export interface RdpMonitor {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Percent, 100 to 500. */
  scale: number;
  primary: boolean;
}

/** The argv value the owner's page sends its monitors with. */
export const MONITORS_ARGUMENT = "termix-monitors";
export const MAX_MONITORS = 4;

const between = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && Number(value) >= min && Number(value) <= max;

/** The size of the one picture they share. */
export function monitorBounds(monitors: readonly RdpMonitor[]): {
  width: number;
  height: number;
} {
  const left = Math.min(...monitors.map((m) => m.x));
  const top = Math.min(...monitors.map((m) => m.y));
  return {
    width: Math.max(...monitors.map((m) => m.x + m.width)) - left,
    height: Math.max(...monitors.map((m) => m.y + m.height)) - top,
  };
}

function overlap(a: RdpMonitor, b: RdpMonitor): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/**
 * The monitors the page asked for. Empty means back to one, null means the
 * list can't be used.
 */
export function parseMonitors(value: string): RdpMonitor[] | null {
  let list: unknown;
  try {
    list = JSON.parse(value);
  } catch {
    return null;
  }
  if (!Array.isArray(list) || list.length > MAX_MONITORS) return null;
  if (list.length < 2) return [];
  const monitors: RdpMonitor[] = [];
  for (const raw of list) {
    const m = (raw ?? {}) as Record<string, unknown>;
    if (
      !between(m.x, -32768, 32767) ||
      !between(m.y, -32768, 32767) ||
      !between(m.width, 200, 8192) ||
      m.width % 2 !== 0 ||
      !between(m.height, 200, 8192) ||
      !between(m.scale, 100, 500)
    ) {
      return null;
    }
    const primary = m.primary === true;
    if (primary && (m.x !== 0 || m.y !== 0)) return null;
    monitors.push({
      x: m.x,
      y: m.y,
      width: m.width,
      height: m.height,
      scale: m.scale,
      primary,
    });
  }
  if (monitors.filter((m) => m.primary).length !== 1) return null;
  if (monitors.some((a, i) => monitors.slice(i + 1).some((b) => overlap(a, b))))
    return null;
  const { width, height } = monitorBounds(monitors);
  return screenTooLarge(width, height) ? null : monitors;
}
