import { describe, expect, it } from "vitest";
import { placeSlots } from "@/features/host-metrics/grid-layout";
import { sanitizeLayout } from "../../../../types/host-metrics/host-metrics.js";
describe("placeSlots", () => {
  it("flows legacy slots into rows by order and column span", () => {
    const slots = placeSlots({
      columns: 3,
      slots: [
        { id: "memory", order: 1, colSpan: 2, height: null },
        { id: "cpu", order: 0, colSpan: 1, height: null },
        { id: "disk", order: 2, colSpan: 1, height: 300 },
      ],
    });
    expect(slots.map(({ id, x, y, w }) => ({ id, x, y, w }))).toEqual([
      { id: "cpu", x: 0, y: 0, w: 4 },
      { id: "memory", x: 4, y: 0, w: 8 },
      { id: "disk", x: 0, y: 1, w: 4 },
    ]);
  });

  it("converts legacy pixel widths and keeps saved positions", () => {
    const slots = placeSlots({
      columns: 3,
      slots: [
        { id: "cpu", order: 0, colSpan: 1, height: null, width: 688 },
        { id: "gpu", order: 1, colSpan: 1, height: null, x: 11, y: 40, w: 4 },
      ],
    });
    expect(slots.find((s) => s.id === "gpu")).toMatchObject({ x: 8, y: 40 });
    expect(slots.find((s) => s.id === "cpu")).toMatchObject({ x: 0, w: 6 });
  });
});
describe("sanitizeLayout grid positions", () => {
  it("keeps valid positions, clamps them to the grid and drops partial ones", () => {
    const layout = sanitizeLayout({
      columns: 3,
      slots: [
        { id: "cpu", colSpan: 1, x: 11, y: 40.4, w: 6 },
        { id: "memory", colSpan: 1, x: 0, y: -5, w: 1 },
        { id: "disk", colSpan: 1, x: 2, w: 4 },
      ],
    })!;
    expect(layout.slots[0]).toMatchObject({ x: 6, y: 40, w: 6 });
    expect(layout.slots[1]).toMatchObject({ x: 0, y: 0, w: 2 });
    expect(layout.slots[2]).not.toHaveProperty("x");
  });
});
