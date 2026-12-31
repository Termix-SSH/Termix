import { describe, it, expect } from "vitest";
import { searchSettings } from "@/settings/search";
const items = [
  { place: "look", entry: { id: "look.font", labelKey: "Font size" } },
  { place: "look", entry: { id: "look.accent", labelKey: "Accent color" } },
  {
    place: "plugin:fixture",
    pageName: "Tmux Monitor",
    entry: { id: "settings", labelKey: "Refresh interval" },
  },
];
describe("settings search", () => {
  it("finds just the matching rows", () =>
    expect(searchSettings(items, "font", (k) => k)).toEqual([items[0]]));
  it("finds all rows under a matching place name", () =>
    expect(searchSettings(items, "look", (k) => k)).toEqual(items.slice(0, 2)));
  it("finds plugin fields by the page name and setting label together", () =>
    expect(searchSettings(items, "tmux interval", (k) => k)).toEqual([
      items[2],
    ]));
  it("clears an empty query", () =>
    expect(searchSettings(items, "  ", (k) => k)).toEqual([]));
});
