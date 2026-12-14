import { describe, expect, it } from "vitest";
import {
  defaultLayout,
  resolveLayout,
  sanitizeLayout,
  sanitizePinnedPages,
} from "@/shell/layout/layout-settings";

describe("layout settings", () => {
  it("defaults to layout A", () => {
    expect(defaultLayout()).toEqual({
      tabBar: false,
      toolRow: "top",
      sidebarSide: "left",
      pinnedPages: true,
      openInTree: true,
      bottomBar: true,
      osLogos: true,
      pluginBadges: true,
      hostMenuButton: true,
      pageList: "list",
      firstTool: "",
    });
  });

  it("keeps only known keys that differ from the default", () => {
    expect(
      sanitizeLayout({
        tabBar: true,
        toolRow: "top",
        bogus: 1,
        sidebarSide: "middle",
        osLogos: "hide",
      }),
    ).toEqual({ tabBar: true, osLogos: false });
  });

  it("maps old values and words to current ones", () => {
    expect(
      sanitizeLayout({
        toolRow: "side",
        sidebarSide: "end",
        pageList: "more",
        bottomBar: 0,
        pinnedPages: "off",
      }),
    ).toEqual({
      toolRow: "left",
      sidebarSide: "right",
      pageList: "button",
      bottomBar: false,
      pinnedPages: false,
    });
  });

  it("drops a broken first tool id and reads nothing from junk", () => {
    expect(sanitizeLayout({ firstTool: "../../etc" })).toBeUndefined();
    expect(sanitizeLayout({ firstTool: "files" })).toEqual({
      firstTool: "files",
    });
    expect(sanitizeLayout(null)).toBeUndefined();
    expect(sanitizeLayout([1, 2])).toBeUndefined();
    expect(sanitizeLayout("tabBar")).toBeUndefined();
  });

  it("resolves a stored layout over the defaults", () => {
    expect(resolveLayout({ tabBar: true }).tabBar).toBe(true);
    expect(resolveLayout(undefined)).toEqual(defaultLayout());
  });

  it("cleans pinned pages", () => {
    expect(
      sanitizePinnedPages(["dashboard", "dashboard", 5, "bad id", "notes"]),
    ).toEqual(["dashboard", "notes"]);
    expect(sanitizePinnedPages("dashboard")).toBeUndefined();
    expect(
      sanitizePinnedPages(Array.from({ length: 60 }, (_, i) => `p${i}`)),
    ).toHaveLength(40);
  });
});
