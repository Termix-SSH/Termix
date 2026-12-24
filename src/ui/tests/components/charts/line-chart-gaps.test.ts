import { describe, expect, it } from "vitest";
import { buildLinePath } from "@/components/charts/line-geometry";
import { gapStarts } from "@/components/charts/line-geometry";
import { pointPositions } from "@/components/charts/line-geometry";

const at = (minute: number) =>
  new Date(Date.UTC(2026, 11, 15, 10, minute)).toISOString();

describe("line chart time axis", () => {
  it("places points by their time", () => {
    expect(pointPositions([at(0), at(1), at(4)], 3)).toEqual([0, 0.25, 1]);
  });

  it("spaces points evenly when times are missing or broken", () => {
    expect(pointPositions([], 3)).toEqual([0, 0.5, 1]);
    expect(pointPositions(["x", "y", "z"], 3)).toEqual([0, 0.5, 1]);
    expect(pointPositions([at(0), at(0)], 2)).toEqual([0, 1]);
  });

  it("starts a new line after a long pause in samples", () => {
    const times = [0, 1, 2, 3, 20, 21, 22].map(at);
    const positions = pointPositions(times, times.length);
    expect([...gapStarts(positions)]).toEqual([4]);
    const path = buildLinePath(
      [1, 2, 3, 4, 5, 6, 7],
      100,
      50,
      [0, 10],
      positions,
      gapStarts(positions),
    );
    expect(path.match(/M/g)).toHaveLength(2);
  });

  it("finds no gaps in steady samples or tiny series", () => {
    expect(gapStarts(pointPositions([0, 1, 2, 3, 4].map(at), 5)).size).toBe(0);
    expect(gapStarts([0, 1]).size).toBe(0);
  });

  it("still breaks the line on missing values", () => {
    expect(
      buildLinePath([1, null, 3], 10, 10, [0, 10]).match(/M/g),
    ).toHaveLength(2);
  });
});
