import { describe, expect, it } from "vitest";
import { findOverlaps } from "./lib/overlap-core.mjs";

const box = (
  text: string,
  left: number,
  top: number,
  w = 100,
  h = 20,
  layer = 0,
) => ({
  text,
  layer,
  left,
  top,
  right: left + w,
  bottom: top + h,
});

describe("findOverlaps", () => {
  it("passes text side by side", () => {
    expect(findOverlaps([box("Name", 0, 0), box("Address", 110, 0)])).toEqual(
      [],
    );
  });

  it("finds text drawn over other text", () => {
    const faults = findOverlaps([box("Name", 0, 0), box("Badge", 20, 5)]);
    expect(faults).toEqual([
      { kind: "overlap", message: '"Name" and "Badge" overlap' },
    ]);
  });

  it("ignores a float over the page", () => {
    expect(
      findOverlaps([box("Name", 0, 0), box("Menu item", 0, 0, 100, 20, 1)]),
    ).toEqual([]);
  });

  it("ignores a small touch at the edges", () => {
    expect(findOverlaps([box("A", 0, 0), box("B", 98, 18)])).toEqual([]);
  });
});
