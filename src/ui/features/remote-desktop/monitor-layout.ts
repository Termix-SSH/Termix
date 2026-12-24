/**
 * Where each window of an RDP session sits on the session's desktop, and
 * which spot of it the pointer is over. No windows here, only numbers.
 */
import { getGuacamoleDisplaySize } from "./guacamole-display-size.ts";

export interface Point {
  x: number;
  y: number;
}

export interface Region extends Point {
  width: number;
  height: number;
}

/** What the session is asked for. Matches RdpMonitor in the engine. */
export interface SessionMonitor extends Region {
  /** Percent. */
  scale: number;
  primary: boolean;
}

/** A window's picture area, in CSS pixels on the person's screens. */
export interface WindowPlace {
  place: Region;
  pixelRatio: number;
}

/** The engine refuses longer sides, see its limits.ts. Four 4K screens fit. */
const MAX_SIDE = 16_384;
const MAX_PIXELS = 4 * 3840 * 2176;

export function bounds(regions: readonly Region[]): Region {
  const x = Math.min(...regions.map((r) => r.x));
  const y = Math.min(...regions.map((r) => r.y));
  return {
    x,
    y,
    width: Math.max(...regions.map((r) => r.x + r.width)) - x,
    height: Math.max(...regions.map((r) => r.y + r.height)) - y,
  };
}

export function contains(region: Region, { x, y }: Point): boolean {
  return (
    x >= region.x &&
    y >= region.y &&
    x < region.x + region.width &&
    y < region.y + region.height
  );
}

const overlap = (a: Region, b: Region) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

function pack(windows: readonly WindowPlace[], dpi?: number, ratio?: number) {
  const sized = windows.map(({ place, pixelRatio }) => {
    const size = getGuacamoleDisplaySize(
      place.width,
      place.height,
      "rdp",
      ratio ?? pixelRatio,
      dpi,
    );
    return {
      place,
      width: size.width,
      height: size.height,
      scale: Math.min(500, Math.max(100, Math.round((size.dpi! * 100) / 96))),
    };
  });
  const [main, ...others] = sized;
  const center = (r: Region) => ({
    x: r.x + r.width / 2,
    y: r.y + r.height / 2,
  });
  const from = center(main.place);
  const placed: SessionMonitor[] = [
    {
      x: 0,
      y: 0,
      width: main.width,
      height: main.height,
      scale: main.scale,
      primary: true,
    },
  ];
  const at = new Map<number, SessionMonitor>();
  let [left, right, top, bottom] = [0, main.width, 0, main.height];
  const beside = others
    .map((window, index) => {
      const to = center(window.place);
      // One lying on the main window is new and goes to the right of it.
      const isOver = contains(main.place, to);
      const dx = isOver ? 1 : (to.x - from.x) / main.place.width;
      const dy = isOver ? 0 : (to.y - from.y) / main.place.height;
      return { window, index, dx, dy, sideways: Math.abs(dx) >= Math.abs(dy) };
    })
    // The nearest one is next to the main window, those in a row come first.
    .sort(
      (a, b) =>
        Number(b.sideways) - Number(a.sideways) ||
        Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy),
    );
  for (const { window, index, dx, dy, sideways } of beside) {
    const { width, height, scale } = window;
    const monitor = { x: 0, y: 0, width, height, scale, primary: false };
    if (sideways && dx < 0) {
      left -= width;
      monitor.x = left;
    } else if (sideways) {
      monitor.x = right;
      right += width;
    } else if (dy < 0) {
      top -= height;
      monitor.y = top;
    } else {
      monitor.y = bottom;
      // A taller window beside the main one may already reach down here.
      for (const other of placed) {
        if (overlap(monitor, other)) monitor.y = other.y + other.height;
      }
      bottom = monitor.y + height;
    }
    placed.push(monitor);
    at.set(index, monitor);
  }
  return [placed[0], ...others.map((_, index) => at.get(index)!)];
}

/**
 * The monitors for a main window and its extra ones, in the same order. They
 * touch each other and lie the way the windows do on the real screens. Null
 * when they are more pixels than a session may have.
 */
export function arrangeMonitors(
  windows: readonly WindowPlace[],
  dpi?: number,
): SessionMonitor[] | null {
  const fits = (list: SessionMonitor[]) => {
    const { width, height } = bounds(list);
    return (
      width <= MAX_SIDE && height <= MAX_SIDE && width * height <= MAX_PIXELS
    );
  };
  const sharp = pack(windows, dpi);
  if (fits(sharp)) return sharp;
  const plain = pack(windows, dpi, 1);
  return fits(plain) ? plain : null;
}

/** A window that shows a part of the session. */
export interface MonitorView {
  /** The part, counted from the top left of the whole picture. */
  region: Region;
  /** Where that part starts on the person's screens, in CSS pixels. */
  origin: Point;
  /** CSS pixels for one of the session's. */
  scale: number;
}

/**
 * Where a pointer is on the whole picture. During a drag the events stay with
 * the window it began in, so a point past that window's edge may be over
 * another one. Between two windows it rests at the edge.
 */
export function crossWindows(
  from: MonitorView,
  views: readonly MonitorView[],
  point: Point,
): Point {
  if (contains(from.region, point)) return point;
  const screen = {
    x: from.origin.x + (point.x - from.region.x) * from.scale,
    y: from.origin.y + (point.y - from.region.y) * from.scale,
  };
  for (const { region, origin, scale } of views) {
    const there = {
      x: region.x + (screen.x - origin.x) / scale,
      y: region.y + (screen.y - origin.y) / scale,
    };
    if (contains(region, there)) return there;
  }
  const { x, y, width, height } = from.region;
  return {
    x: Math.min(Math.max(point.x, x), x + width - 1),
    y: Math.min(Math.max(point.y, y), y + height - 1),
  };
}
