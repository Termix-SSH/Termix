import { describe, expect, it } from "vitest";
import {
  CARD_GAP,
  FOLDER_HEIGHT,
  columnsFor,
  gridFromCanvas,
  placeSlots,
  settleTiles,
  slotsForItems,
  slotsFromPlaced,
  tileBoxes,
} from "@/components/card-grid/layout";
import {
  decodeGrid,
  decodeSlots,
  gridFromColumns,
  mergeOldCards,
} from "@/dashboard/dashboard-layout";

// Layouts below were read from a real dev server's saved data (Dec 2026).
const REAL_DASHBOARD_GRID = [
  "stats_bar_0|fleet|0|0|12|150||",
  "host_status_0|hosts|0|150|8|440||%7B%22show%22%3A%22all%22%7D",
  "recent_activity_0|recent_activity|8|150|4|440||",
];

const REAL_METRICS_LAYOUT = {
  columns: 3,
  slots: [
    { id: "cpu", order: 0, colSpan: 1, height: 400, x: 0, y: 0, w: 4 },
    { id: "memory", order: 1, colSpan: 1, height: 400, x: 4, y: 0, w: 4 },
    { id: "disk", order: 2, colSpan: 1, height: 400, x: 8, y: 0, w: 4 },
    { id: "uptime", order: 3, colSpan: 1, height: 170, x: 0, y: 400, w: 3 },
    {
      id: "temperature",
      order: 4,
      colSpan: 1,
      height: 170,
      x: 3,
      y: 400,
      w: 3,
    },
    { id: "system", order: 5, colSpan: 2, height: 170, x: 6, y: 400, w: 6 },
    { id: "network", order: 6, colSpan: 2, height: 340, x: 0, y: 570, w: 6 },
    {
      id: "login_stats",
      order: 7,
      colSpan: 2,
      height: 340,
      x: 6,
      y: 570,
      w: 6,
    },
    { id: "processes", order: 8, colSpan: 2, height: 340, x: 0, y: 910, w: 6 },
    { id: "ports", order: 9, colSpan: 2, height: 340, x: 6, y: 910, w: 6 },
    {
      id: "firewall",
      order: 10,
      colSpan: 3,
      height: 300,
      x: 0,
      y: 1250,
      w: 12,
    },
  ],
};

// What Host Metrics saved before cards had grid positions (26.10 and older).
const LEGACY_METRICS_LAYOUT = {
  columns: 3,
  slots: [
    { id: "memory", order: 1, colSpan: 2, height: null },
    { id: "cpu", order: 0, colSpan: 1, height: null },
    { id: "disk", order: 2, colSpan: 1, height: 300 },
    { id: "network", order: 3, colSpan: 1, height: null, width: 688 },
  ],
};

const rows = (boxes: { id: string; y: number }[]) => {
  const byY = new Map<number, string[]>();
  for (const box of boxes) byY.set(box.y, [...(byY.get(box.y) ?? []), box.id]);
  return [...byY.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, ids]) => ids.sort());
};

describe("old dashboard layouts", () => {
  it("reads a real saved grid and keeps its rows with the gap", () => {
    const cards = mergeOldCards(decodeGrid(REAL_DASHBOARD_GRID)!);
    expect(cards.map((card) => [card.id, card.x, card.w, card.h])).toEqual([
      ["fleet", 0, 12, 150],
      ["hosts", 0, 8, 440],
      ["recent_activity", 8, 4, 440],
    ]);
    expect(cards[1].config).toEqual({ show: "all" });
    const settled = settleTiles(
      tileBoxes(
        cards.map((card) => ({ ...card, id: card.key })),
        {},
      ),
      CARD_GAP,
    );
    expect(rows(settled)).toEqual([
      ["stats_bar_0"],
      ["host_status_0", "recent_activity_0"],
    ]);
    expect(settled.find((box) => box.id === "host_status_0")!.y).toBe(
      150 + CARD_GAP,
    );
  });

  it("moves the column layout from before the grid into it", () => {
    const old = decodeSlots([
      "stats_bar_0|stats_bar|main|0|",
      "host_status_0|host_status|main|1|400",
      "recent_activity_0|recent_activity|side|0|",
    ])!;
    const cards = mergeOldCards(gridFromColumns(old));
    const byId = Object.fromEntries(cards.map((card) => [card.id, card]));
    expect(Object.keys(byId).sort()).toEqual([
      "fleet",
      "hosts",
      "recent_activity",
    ]);
    expect(byId.hosts.config).toEqual({ show: "all" });
    // The side column stays to the right of the main one.
    expect(byId.recent_activity.x).toBeGreaterThan(byId.hosts.x);
  });
});

describe("old Host Metrics layouts", () => {
  it("keeps a real saved layout's places and rows", () => {
    const placed = placeSlots(REAL_METRICS_LAYOUT);
    expect(placed.map(({ id, x, w }) => [id, x, w])).toEqual(
      REAL_METRICS_LAYOUT.slots.map(({ id, x, w }) => [id, x, w]),
    );
    const settled = settleTiles(
      tileBoxes(
        placed.map((slot) => ({ ...slot, h: slot.height })),
        {},
      ),
      CARD_GAP,
    );
    expect(rows(settled)).toEqual([
      ["cpu", "disk", "memory"],
      ["system", "temperature", "uptime"],
      ["login_stats", "network"],
      ["ports", "processes"],
      ["firewall"],
    ]);
  });

  it("writes it back unchanged for older apps", () => {
    const back = slotsFromPlaced(placeSlots(REAL_METRICS_LAYOUT));
    expect(back).toEqual(REAL_METRICS_LAYOUT.slots);
  });

  it("flows a layout from before grid positions into rows", () => {
    const placed = placeSlots(LEGACY_METRICS_LAYOUT);
    expect(placed.map(({ id, x, y, w }) => ({ id, x, y, w }))).toEqual([
      { id: "cpu", x: 0, y: 0, w: 4 },
      { id: "memory", x: 4, y: 0, w: 8 },
      { id: "disk", x: 0, y: 1, w: 4 },
      { id: "network", x: 4, y: 1, w: 6 },
    ]);
    const back = slotsFromPlaced(placed);
    expect(back.map(({ id, order, colSpan }) => [id, order, colSpan])).toEqual([
      ["cpu", 0, 1],
      ["memory", 1, 2],
      ["disk", 2, 1],
      ["network", 3, 2],
    ]);
    expect(back.find((slot) => slot.id === "network")).not.toHaveProperty(
      "width",
    );
  });

  it("keeps saved positions next to legacy ones", () => {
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

describe("old Homepage layouts", () => {
  const none = () => false;
  const size = () => ({ w: 300, h: 150 });

  it("keeps widgets between 2 and 12 columns", () => {
    expect(columnsFor(10)).toBe(2);
    expect(columnsFor(300)).toBe(3);
    expect(columnsFor(5000)).toBe(12);
  });

  it("moves canvas pixels to columns from the top left widget", () => {
    const slots = gridFromCanvas(
      [
        { itemId: 2, x: 50400, y: 50000, w: 600, h: 200 },
        { itemId: 1, x: 50000, y: 50000, w: 300, h: 200 },
      ],
      none,
    );
    expect(slots).toEqual([
      { id: "1", x: 0, y: 0, w: 3, h: 200 },
      { id: "2", x: 4, y: 0, w: 6, h: 200 },
    ]);
  });

  it("scales a wide layout down to fit 12 columns", () => {
    const slots = gridFromCanvas(
      [
        { itemId: 1, x: 0, y: 0, w: 1200, h: 100 },
        { itemId: 2, x: 1200, y: 0, w: 1200, h: 100 },
      ],
      none,
    );
    expect(slots.map((slot) => [slot.x, slot.w])).toEqual([
      [0, 6],
      [6, 6],
    ]);
  });

  it("turns folders into headings", () => {
    const [slot] = gridFromCanvas(
      [{ itemId: 7, x: 0, y: 0, w: 900, h: 600 }],
      (id) => id === 7,
    );
    expect(slot.h).toBe(FOLDER_HEIGHT);
  });

  it("converts a layout saved by the old canvas", () => {
    const slots = slotsForItems(
      { entries: [{ itemId: 1, x: 900, y: 900, w: 600, h: 300 }] },
      [1],
      size,
      none,
    );
    expect(slots).toEqual([{ id: "1", x: 0, y: 0, w: 6, h: 300 }]);
  });

  it("reads a version 2 grid as it is and adds new items at the bottom", () => {
    const slots = slotsForItems(
      {
        version: 2,
        entries: [{ itemId: 1, x: 6, y: 0, w: 6, h: 200 }],
      },
      [1, 2],
      size,
      none,
    );
    expect(slots[0]).toEqual({ id: "1", x: 6, y: 0, w: 6, h: 200 });
    expect(slots[1]).toMatchObject({ id: "2", x: 0, w: 3, h: 150 });
  });
});
