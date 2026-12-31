import { describe, expect, it } from "vitest";
import { sanitizeLayout } from "../../../../types/host-metrics/host-metrics.js";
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
