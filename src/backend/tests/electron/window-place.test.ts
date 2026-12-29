import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const { restorePlace, placeOf } = createRequire(import.meta.url)(
  "../../../../electron/window-place.cjs",
);

const screens = [
  { x: 0, y: 0, width: 1920, height: 1040 },
  { x: 1920, y: 0, width: 1280, height: 1000 },
];

describe("window place", () => {
  it("opens where it was closed", () => {
    expect(
      restorePlace(
        { x: 2000, y: 50, width: 1000, height: 700, maximized: false },
        screens,
      ),
    ).toEqual({
      x: 2000,
      y: 50,
      width: 1000,
      height: 700,
      maximized: false,
      fullScreen: false,
    });
  });

  it("keeps the window maximized", () => {
    expect(
      restorePlace(
        { x: 10, y: 10, width: 1200, height: 800, maximized: true },
        screens,
      )?.maximized,
    ).toBe(true);
  });

  it("keeps the window in full screen", () => {
    expect(
      restorePlace(
        { x: 10, y: 10, width: 1200, height: 800, fullScreen: true },
        screens,
      )?.fullScreen,
    ).toBe(true);
  });

  it("falls back when the screen it was on is gone", () => {
    expect(
      restorePlace({ x: 3400, y: 100, width: 1000, height: 700 }, screens),
    ).toBeNull();
    expect(
      restorePlace({ x: 100, y: -500, width: 1000, height: 700 }, screens),
    ).toBeNull();
  });

  it("shrinks a window larger than its screen", () => {
    expect(
      restorePlace({ x: 0, y: 0, width: 4000, height: 3000 }, screens),
    ).toMatchObject({ width: 1920, height: 1040 });
  });

  it("ignores broken or tiny saved values", () => {
    expect(restorePlace(undefined, screens)).toBeNull();
    expect(
      restorePlace({ x: "1", y: 0, width: 900, height: 700 }, screens),
    ).toBeNull();
    expect(
      restorePlace({ x: 0, y: 0, width: 100, height: 100 }, screens),
    ).toBeNull();
    expect(
      restorePlace({ x: 0, y: 0, width: 900, height: 700 }, "nope"),
    ).toBeNull();
  });

  it("saves the size from before maximize", () => {
    const win = {
      getNormalBounds: () => ({ x: 5, y: 6, width: 1100, height: 750 }),
      isMaximized: () => true,
      isFullScreen: () => true,
    };
    expect(placeOf(win)).toEqual({
      x: 5,
      y: 6,
      width: 1100,
      height: 750,
      maximized: true,
      fullScreen: true,
    });
  });
});
