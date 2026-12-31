import { describe, expect, it } from "vitest";
import { CARD_GAP } from "@/components/card-grid/layout";
import {
  autoSlots,
  decodeGrid,
  decodeSlots,
  defaultGrid,
  encodeGrid,
  encodeSlots,
  gridFromColumns,
  legacyDefaultGrid,
  mergeOldCards,
  sameGrid,
  type GridCard,
  type StoredSlot,
} from "@/dashboard/dashboard-layout";

const base: StoredSlot[] = [
  { key: "stats_0", id: "stats_bar", panel: "main", order: 0, height: 76 },
  {
    key: "quick_0",
    id: "quick_actions",
    panel: "side",
    order: 0,
    height: null,
  },
];

describe("dashboard layout", () => {
  it("round trips through preference strings", () => {
    expect(decodeSlots(encodeSlots(base))).toEqual(base);
  });

  it("refuses broken saved layouts", () => {
    expect(decodeSlots(null)).toBeNull();
    expect(decodeSlots([])).toBeNull();
    expect(decodeSlots(["a|b|middle|0|"])).toBeNull();
    expect(decodeSlots([42])).toBeNull();
  });

  it("puts Needs attention first when a plugin offers it", () => {
    const slots = autoSlots(base, ["attention", "docker-hosts"]);
    expect(slots[0]).toMatchObject({
      id: "attention",
      panel: "main",
      order: 0,
    });
    expect(slots.find((s) => s.id === "stats_bar")?.order).toBe(1);
    expect(slots.find((s) => s.id === "quick_actions")?.order).toBe(0);
  });

  it("leaves the layout alone without it", () => {
    expect(autoSlots(base, ["docker-hosts"])).toBe(base);
  });
});

describe("dashboard grid", () => {
  const cards = [
    { key: "a_0", id: "stats_bar", x: 0, y: 0, w: 8, h: 76 },
    {
      key: "ops_1",
      id: "ops-signal",
      x: 8,
      y: 0,
      w: 4,
      h: null,
      title: "Disk | space",
      config: { signal: "host-metrics.health", hostId: 3 },
    },
  ];

  it("round trips cards with titles and settings", () => {
    expect(decodeGrid(encodeGrid(cards))).toEqual(cards);
  });

  it("refuses broken lines and drops a broken config", () => {
    expect(decodeGrid(null)).toBeNull();
    expect(decodeGrid(["a|b|x|0|4|"])).toBeNull();
    expect(decodeGrid([7])).toBeNull();
    expect(decodeGrid(["a|b|0|0|4||Title|%7Bbad"])).toEqual([
      { key: "a", id: "b", x: 0, y: 0, w: 4, h: null, title: "Title" },
    ]);
  });

  it("moves the old columns onto the grid in order", () => {
    const grid = gridFromColumns([
      ...base,
      {
        key: "host_0",
        id: "host_status",
        panel: "main",
        order: 1,
        height: null,
      },
    ]);
    expect(grid).toEqual([
      { key: "stats_0", id: "stats_bar", x: 0, y: 0, w: 8, h: 76 },
      { key: "host_0", id: "host_status", x: 0, y: 76, w: 8, h: 360 },
      { key: "quick_0", id: "quick_actions", x: 8, y: 0, w: 4, h: 360 },
    ]);
    expect(sameGrid(grid, [...grid])).toBe(true);
  });
});

describe("default dashboard grid", () => {
  const end = (grid: GridCard[]) =>
    Math.max(...grid.map((card) => card.y + (card.h ?? 0)));

  it("puts fleet numbers on top and hosts beside recent activity", () => {
    const grid = defaultGrid([]);
    expect(grid.map((c) => c.id)).toEqual([
      "fleet",
      "hosts",
      "recent_activity",
    ]);
    expect(grid[0]).toMatchObject({ x: 0, y: 0, w: 12, h: 104 });
    expect(grid[1]).toMatchObject({ x: 0, w: 6 });
    expect(grid[2]).toMatchObject({ x: 6, w: 6, y: grid[1].y });
  });

  it("adds alerts and links when their apps are on", () => {
    const grid = defaultGrid(["alerts-inbox", "service_links", "other"]);
    expect(grid.map((c) => c.id)).toEqual([
      "fleet",
      "hosts",
      "alerts-inbox",
      "recent_activity",
      "service_links",
    ]);
    expect(grid.slice(1, 4).map((c) => c.w)).toEqual([4, 4, 4]);
    const links = grid[4];
    expect(links).toMatchObject({ x: 0, w: 12, y: end(grid.slice(0, 4)) });
  });

  it("leaves Needs attention and Clock for the card picker", () => {
    expect(defaultGrid(["attention", "clock"]).map((card) => card.id)).toEqual([
      "fleet",
      "hosts",
      "recent_activity",
    ]);
  });

  it("keeps every card inside the 12 columns", () => {
    for (const grid of [
      defaultGrid([]),
      defaultGrid(["attention", "alerts-inbox", "service_links"]),
    ])
      for (const card of grid) expect(card.x + card.w).toBeLessThanOrEqual(12);
  });

  it("grows the host row so the dashboard reaches the bottom of the view", () => {
    // The view's padding above and below and the gap between rows take room.
    expect(end(defaultGrid([], 1200))).toBe(1200 - 3 * CARD_GAP);
    expect(end(defaultGrid(["service_links"], 1300))).toBe(1300 - 4 * CARD_GAP);
    expect(end(defaultGrid([], 300))).toBe(end(defaultGrid([])));
  });
});

describe("merged cards in saved layouts", () => {
  it("swaps old cards for the card they became, at the same spot", () => {
    const saved: GridCard[] = [
      { key: "s", id: "stats_bar", x: 0, y: 0, w: 12, h: 76 },
      { key: "h", id: "host_status", x: 0, y: 76, w: 8, h: 440 },
      { key: "r", id: "recent_activity", x: 8, y: 76, w: 4, h: 440 },
    ];
    // The fleet card is taller than the old strip, so the rest move down.
    expect(mergeOldCards(saved)).toEqual([
      { key: "s", id: "fleet", x: 0, y: 0, w: 12, h: 150 },
      {
        key: "h",
        id: "hosts",
        x: 0,
        y: 150,
        w: 8,
        h: 440,
        config: { show: "all" },
      },
      { key: "r", id: "recent_activity", x: 8, y: 150, w: 4, h: 440 },
    ]);
  });

  it("keeps one fleet card when several old cards became it", () => {
    const saved: GridCard[] = [
      { key: "c", id: "counters_bar", x: 0, y: 76, w: 8, h: 52 },
      { key: "s", id: "stats_bar", x: 0, y: 0, w: 8, h: 76 },
      { key: "b", id: "busiest-hosts", x: 8, y: 0, w: 4, h: 200 },
    ];
    expect(mergeOldCards(saved)).toEqual([
      { key: "s", id: "fleet", x: 0, y: 0, w: 8, h: 150 },
    ]);
  });

  it("moves cards up into the place of a dropped one", () => {
    const saved: GridCard[] = [
      { key: "s", id: "stats_bar", x: 0, y: 0, w: 12, h: 200 },
      { key: "c", id: "counters_bar", x: 0, y: 200, w: 12, h: 52 },
      { key: "r", id: "recent_activity", x: 0, y: 252, w: 12, h: 300 },
    ];
    expect(mergeOldCards(saved).map((c) => [c.id, c.y, c.h])).toEqual([
      ["fleet", 0, 200],
      ["recent_activity", 200, 300],
    ]);
  });

  it("makes room for wrapped fleet readings on a narrow dashboard", () => {
    const grid = defaultGrid([], 0, false, 150);
    expect(grid[0].h).toBe(150);
    expect(grid[1].y).toBe(150);
  });

  it("keeps an existing fleet card and drops the old ones", () => {
    const saved: GridCard[] = [
      { key: "f", id: "fleet", x: 0, y: 200, w: 12, h: 112 },
      { key: "s", id: "stats_bar", x: 0, y: 0, w: 12, h: 76 },
    ];
    expect(mergeOldCards(saved).map((c) => c.key)).toEqual(["f"]);
  });

  it("keeps settings on a merged host list", () => {
    const saved: GridCard[] = [
      {
        key: "h",
        id: "host_status",
        x: 0,
        y: 0,
        w: 6,
        h: 300,
        config: { a: 1 },
      },
      { key: "p", id: "hosts", x: 6, y: 0, w: 6, h: 300 },
    ];
    expect(mergeOldCards(saved)[0].config).toEqual({ show: "all", a: 1 });
    expect(mergeOldCards(saved)).toHaveLength(2);
  });

  it("returns the same layout when nothing was merged", () => {
    const saved = defaultGrid(["alerts-inbox"]);
    expect(mergeOldCards(saved)).toBe(saved);
  });

  it("knows the old default so it can be replaced", () => {
    expect(legacyDefaultGrid([]).map((c) => c.id)).toEqual([
      "stats_bar",
      "host_status",
      "recent_activity",
    ]);
  });
});

describe("a card too long for one saved line", () => {
  const card = { key: "a_1", id: "a", x: 0, y: 0, w: 4, h: 200 };
  const read = (extra: object) =>
    decodeGrid(encodeGrid([{ ...card, ...extra }]));

  it("keeps the card and its settings without the long name", () => {
    expect(read({ title: "名".repeat(30), config: { id: 1 } })).toEqual([
      { ...card, config: { id: 1 } },
    ]);
  });

  it("keeps the card when the settings are too long", () => {
    expect(read({ title: "Name", config: { q: "x".repeat(300) } })).toEqual([
      { ...card, title: "Name" },
    ]);
  });
});
