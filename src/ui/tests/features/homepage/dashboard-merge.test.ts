import { describe, expect, it } from "vitest";
import { BOTTOM } from "@/components/tile-grid/layout";
import {
  HOMEPAGE_CARD,
  homepageItemId,
  homepageLayoutFromCards,
  placeHomepageItems,
  type DashboardCard,
} from "@/features/homepage/dashboard-merge";
import type { CanvasWidget } from "@/features/homepage/types";

const size = () => ({ w: 400, h: 120 });

const widget = (id: number, typeId = "clock"): CanvasWidget =>
  ({ id, typeId, title: null, config: {} }) as CanvasWidget;

// A dashboard as 26.12.1 saved it: stats strip, host status and activity.
const dashboard: DashboardCard[] = [
  { key: "stats_bar_0", id: "stats_bar", x: 0, y: 0, w: 12, h: 76 },
  { key: "host_status_0", id: "host_status", x: 0, y: 76, w: 8, h: 440 },
  {
    key: "recent_activity_0",
    id: "recent_activity",
    x: 8,
    y: 76,
    w: 4,
    h: 440,
  },
];

describe("placeHomepageItems", () => {
  it("puts saved Homepage widgets under the dashboard, where they were", () => {
    const merged = placeHomepageItems(
      dashboard,
      [widget(1), widget(2)],
      {
        version: 2,
        entries: [
          { itemId: 1, x: 0, y: 0, w: 6, h: 120 },
          { itemId: 2, x: 6, y: 0, w: 6, h: 200 },
        ],
      },
      size,
    );
    expect(merged.slice(0, 3)).toEqual(dashboard);
    expect(merged.slice(3)).toEqual([
      { key: "hp_1", id: HOMEPAGE_CARD, x: 0, y: 516, w: 6, h: 120 },
      { key: "hp_2", id: HOMEPAGE_CARD, x: 6, y: 516, w: 6, h: 200 },
    ]);
  });

  it("moves an old canvas Homepage over too", () => {
    const merged = placeHomepageItems(
      dashboard,
      [widget(5)],
      { entries: [{ itemId: 5, x: 30, y: 60, w: 600, h: 150 }] },
      size,
    );
    expect(merged[3]).toMatchObject({ key: "hp_5", x: 0, y: 516, w: 6 });
  });

  it("adds widgets the Homepage never placed at the bottom", () => {
    const merged = placeHomepageItems(dashboard, [widget(9)], null, size);
    expect(merged[3]).toMatchObject({ key: "hp_9", y: BOTTOM });
  });

  it("changes nothing once every widget is on the grid", () => {
    const once = placeHomepageItems(dashboard, [widget(1)], null, size);
    expect(placeHomepageItems(once, [widget(1)], null, size)).toBe(once);
    expect(placeHomepageItems(dashboard, [], null, size)).toBe(dashboard);
  });

  it("drops the old preview card and widgets deleted elsewhere", () => {
    const cards: DashboardCard[] = [
      ...dashboard,
      {
        key: "homepage_preview_1",
        id: "homepage_preview",
        x: 0,
        y: 600,
        w: 8,
        h: 320,
      },
      { key: "hp_3", id: HOMEPAGE_CARD, x: 0, y: 920, w: 4, h: 100 },
      { key: "hp_4", id: HOMEPAGE_CARD, x: 4, y: 920, w: 4, h: 100 },
    ];
    const merged = placeHomepageItems(cards, [widget(4)], null, size);
    expect(merged.map((card) => card.key)).toEqual([
      "stats_bar_0",
      "host_status_0",
      "recent_activity_0",
      "hp_4",
    ]);
  });

  it("keeps a folder as a heading", () => {
    const merged = placeHomepageItems(
      [],
      [widget(2, "folder")],
      { entries: [{ itemId: 2, x: 0, y: 0, w: 1200, h: 400 }] },
      size,
    );
    expect(merged[0]).toMatchObject({ key: "hp_2", y: 0, w: 12, h: 36 });
  });
});

describe("homepageItemId", () => {
  it("reads the item from the card key, and nothing from other cards", () => {
    expect(homepageItemId({ id: HOMEPAGE_CARD, key: "hp_12" })).toBe(12);
    expect(homepageItemId({ id: HOMEPAGE_CARD, key: "hp_x" })).toBeNull();
    expect(homepageItemId({ id: "stats_bar", key: "hp_1" })).toBeNull();
  });
});

describe("homepageLayoutFromCards", () => {
  it("writes the widgets back in the Homepage's format, from the top", () => {
    const merged = placeHomepageItems(
      dashboard,
      [widget(1), widget(2)],
      null,
      size,
    );
    const settled = merged.map((card) =>
      card.y === BOTTOM
        ? { ...card, y: card.key === "hp_1" ? 516 : 636 }
        : card,
    );
    expect(homepageLayoutFromCards(settled)).toEqual({
      version: 2,
      entries: [
        { itemId: 1, x: 0, y: 0, w: 4, h: 120 },
        { itemId: 2, x: 0, y: 120, w: 4, h: 120 },
      ],
    });
  });
});
