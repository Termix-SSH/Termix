import { describe, expect, it } from "vitest";
import {
  arrangeMonitors,
  bounds,
  crossWindows,
  type MonitorView,
  type Region,
  type WindowPlace,
} from "@/features/remote-desktop/monitor-layout";

const at = (
  x: number,
  y: number,
  width = 1000,
  height = 800,
  pixelRatio = 1,
): WindowPlace => ({ place: { x, y, width, height }, pixelRatio });
const spots = (windows: WindowPlace[]) =>
  arrangeMonitors(windows)!.map(({ x, y }) => [x, y]);
const overlaps = (a: Region, b: Region) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

describe("the monitors of a session", () => {
  it("lie next to each other the way the windows do", () => {
    const main = at(0, 0);
    expect(spots([main, at(1300, 50)])).toEqual([
      [0, 0],
      [1000, 0],
    ]);
    expect(spots([main, at(-1100, 0)])[1]).toEqual([-1000, 0]);
    expect(spots([main, at(0, -900)])[1]).toEqual([0, -800]);
    expect(spots([main, at(0, 900)])[1]).toEqual([0, 800]);
  });

  it("keep the order of a row, whichever window was opened first", () => {
    expect(spots([at(0, 0), at(2500, 0), at(1200, 0), at(-1200, 0)])).toEqual([
      [0, 0],
      [2000, 0],
      [1000, 0],
      [-1000, 0],
    ]);
  });

  it("put a window that lies on the main one to its right", () => {
    expect(spots([at(0, 0), at(-60, -60)])[1]).toEqual([1000, 0]);
  });

  it("never lie over each other", () => {
    const list = arrangeMonitors([
      at(0, 0),
      at(1100, 0, 1000, 1600),
      at(0, 900, 1400, 800),
    ])!;
    for (const [index, one] of list.entries()) {
      for (const other of list.slice(index + 1)) {
        expect(overlaps(one, other)).toBe(false);
      }
    }
    expect(list.map((monitor) => monitor.primary)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("use real pixels, until those are too many", () => {
    const sharp = arrangeMonitors([at(0, 0, 1000, 800, 2), at(1100, 0)])!;
    expect(sharp[0]).toMatchObject({ width: 2000, height: 1600, scale: 200 });
    expect(sharp[1]).toMatchObject({ width: 1000, height: 800, scale: 100 });
    const large = [0, 4000, 8000].map((x) => at(x, 0, 3840, 2160, 2));
    const plain = arrangeMonitors(large)!;
    expect(plain.every(({ width }) => width === 3840)).toBe(true);
    expect(
      arrangeMonitors([0, 9000, 18000].map((x) => at(x, 0, 8000, 4000))),
    ).toBeNull();
  });
});

describe("the pointer", () => {
  const main: MonitorView = {
    region: { x: 0, y: 0, width: 1000, height: 800 },
    origin: { x: 10, y: 100 },
    scale: 1,
  };
  const second: MonitorView = {
    region: { x: 1000, y: 0, width: 2000, height: 1600 },
    origin: { x: 1100, y: 100 },
    scale: 0.5,
  };

  it("stays where it is inside its window", () => {
    expect(crossWindows(main, [second], { x: 5, y: 6 })).toEqual({
      x: 5,
      y: 6,
    });
  });

  it("goes on in the window it is over, at that one's scale", () => {
    // 1200 on the first picture is 1210 on the screen, 110 into the second.
    expect(crossWindows(main, [second], { x: 1200, y: 50 })).toEqual({
      x: 1220,
      y: 100,
    });
    expect(crossWindows(second, [main], { x: 800, y: 100 })).toEqual({
      x: 990,
      y: 50,
    });
  });

  it("rests at the edge between two windows", () => {
    expect(crossWindows(main, [second], { x: 1050, y: -20 })).toEqual({
      x: 999,
      y: 0,
    });
  });
});

it("bounds go around all of them", () => {
  expect(
    bounds([
      { x: -10, y: 0, width: 10, height: 5 },
      { x: 0, y: -3, width: 20, height: 5 },
    ]),
  ).toEqual({ x: -10, y: -3, width: 30, height: 8 });
});
