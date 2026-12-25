import { describe, expect, it } from "vitest";
import {
  addRange,
  confirmedBytes,
  confirmedOffset,
  parseRanges,
  type Ranges,
} from "../../../features/file-manager/upload-ranges.js";

describe("upload ranges", () => {
  it.each<[string, Ranges, [number, number], Ranges]>([
    ["first", [], [0, 5], [[0, 5]]],
    ["next to it", [[0, 5]], [5, 9], [[0, 9]]],
    [
      "a gap",
      [[0, 5]],
      [7, 9],
      [
        [0, 5],
        [7, 9],
      ],
    ],
    [
      "fills the gap",
      [
        [0, 5],
        [7, 9],
      ],
      [5, 7],
      [[0, 9]],
    ],
    [
      "overlaps both",
      [
        [0, 5],
        [7, 9],
      ],
      [3, 8],
      [[0, 9]],
    ],
    ["inside", [[0, 9]], [2, 4], [[0, 9]]],
    [
      "before",
      [[7, 9]],
      [1, 3],
      [
        [1, 3],
        [7, 9],
      ],
    ],
    ["empty", [[0, 5]], [5, 5], [[0, 5]]],
    ["backwards", [[0, 5]], [9, 7], [[0, 5]]],
  ])("adds a range: %s", (_name, ranges, [from, to], expected) => {
    expect(addRange(ranges, from, to)).toEqual(expected);
  });

  it("only counts what is there from the start", () => {
    expect(confirmedOffset([])).toBe(0);
    expect(confirmedOffset([[3, 9]])).toBe(0);
    expect(
      confirmedOffset([
        [0, 4],
        [6, 9],
      ]),
    ).toBe(4);
    expect(
      confirmedBytes([
        [0, 4],
        [6, 9],
      ]),
    ).toBe(7);
  });

  it("reads broken rows as nothing sent", () => {
    for (const bad of [
      "",
      "nope",
      "{}",
      "[1]",
      '[["0",5]]',
      "[[0,50]]",
      "[[-1,5]]",
      "[[5,1]]",
    ])
      expect(parseRanges(bad, 10), bad).toEqual([]);
    expect(parseRanges("[[0,5],[7,10]]", 10)).toEqual([
      [0, 5],
      [7, 10],
    ]);
  });
});
