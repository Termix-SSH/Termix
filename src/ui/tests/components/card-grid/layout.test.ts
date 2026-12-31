import { describe, expect, it } from "vitest";
import {
  flowTiles,
  sanitizeTiles,
  settleTiles,
  tileBottom,
  tileBoxes,
  tilesFromBoxes,
} from "../../../components/card-grid/layout";

describe("tile grid layout", () => {
  it("settles tiles under the ones above them in the same columns", () => {
    const boxes = settleTiles([
      { id: "a", x: 0, y: 0, w: 6, h: 100 },
      { id: "b", x: 6, y: 0, w: 6, h: 50 },
      { id: "c", x: 6, y: 500, w: 6, h: 50 },
      { id: "d", x: 0, y: 900, w: 12, h: 20 },
    ]);
    const y = Object.fromEntries(boxes.map((box) => [box.id, box.y]));
    expect(y).toEqual({ a: 0, b: 0, c: 50, d: 100 });
    expect(tileBottom(boxes)).toBe(120);
  });

  it("overlaps by the gap when it is negative, for shared borders", () => {
    const boxes = settleTiles(
      [
        { id: "a", x: 0, y: 0, w: 12, h: 100 },
        { id: "b", x: 0, y: 1, w: 12, h: 100 },
      ],
      -1,
    );
    expect(boxes[1].y).toBe(99);
  });

  it("uses measured heights for tiles without a fixed one", () => {
    const boxes = tileBoxes(
      [
        { id: "a", x: 0, y: 0, w: 4, h: null },
        { id: "b", x: 0, y: 0, w: 4, h: 30 },
        { id: "c", x: 0, y: 0, w: 4 },
      ],
      { a: 77 },
      10,
    );
    expect(boxes.map((box) => box.h)).toEqual([77, 30, 10]);
  });
  it("writes settled positions back in reading order", () => {
    const slots = [
      { id: "b", x: 6, y: 300, w: 6, h: 10 },
      { id: "a", x: 0, y: 0, w: 6, h: 10 },
    ];
    const out = tilesFromBoxes(slots, settleTiles(tileBoxes(slots, {})));
    expect(out.map((slot) => [slot.id, slot.y])).toEqual([
      ["a", 0],
      ["b", 0],
    ]);
  });

  it("cleans saved layouts", () => {
    expect(sanitizeTiles("nope")).toEqual([]);
    expect(
      sanitizeTiles([
        { id: "a", x: 11, y: -5, w: 6, h: 3 },
        { id: "a", x: 0, y: 0, w: 4 },
        { x: 0 },
        null,
        { id: "b", x: "x", y: 10, w: 1, h: "big" },
      ]),
    ).toEqual([
      { id: "a", x: 6, y: 0, w: 6, h: 48 },
      { id: "b", x: 0, y: 10, w: 2, h: null },
    ]);
  });

  it("flows small cards two to a row and wide ones on their own", () => {
    const boxes = flowTiles(
      [
        { id: "cpu", x: 0, y: 0, w: 3, h: 100 },
        { id: "mem", x: 3, y: 0, w: 3, h: 120 },
        { id: "disk", x: 6, y: 0, w: 3, h: 90 },
        { id: "procs", x: 0, y: 200, w: 8, h: 300 },
        { id: "ports", x: 8, y: 200, w: 4, h: 300 },
      ],
      10,
    );
    const at = Object.fromEntries(boxes.map((box) => [box.id, box]));
    expect([at.cpu.x, at.cpu.w, at.cpu.y]).toEqual([0, 6, 0]);
    expect([at.mem.x, at.mem.w, at.mem.y]).toEqual([6, 6, 0]);
    // The last one of a row fills it.
    expect([at.disk.x, at.disk.w, at.disk.y]).toEqual([0, 12, 130]);
    expect([at.procs.x, at.procs.w, at.procs.y]).toEqual([0, 12, 230]);
    expect([at.ports.x, at.ports.w, at.ports.y]).toEqual([0, 12, 540]);
  });

  it("keeps half width cards side by side", () => {
    const boxes = flowTiles([
      { id: "a", x: 0, y: 0, w: 6, h: 10 },
      { id: "b", x: 6, y: 0, w: 6, h: 10 },
    ]);
    expect(boxes.map((box) => [box.x, box.w, box.y])).toEqual([
      [0, 6, 0],
      [6, 6, 0],
    ]);
  });
});
