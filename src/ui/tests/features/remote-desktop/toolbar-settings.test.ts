import { describe, expect, it } from "vitest";
import {
  countFittingButtons,
  readToolbarValues,
  visibleButtons,
} from "@/features/remote-desktop/toolbar-settings.js";
import { arrangeButtons, readButtonLayout } from "@/lib/button-layout";
import { KEY_ITEM_IDS } from "@/features/remote-desktop/toolbar-items.js";

const items = ["a", "b", "c", "d"].map((id) => ({ id }));

describe("toolbar settings", () => {
  it("reads the host values with defaults", () => {
    expect(readToolbarValues({})).toEqual({
      position: "top",
      labels: "labeled",
      buttons: { order: [], hidden: KEY_ITEM_IDS },
    });
    expect(
      readToolbarValues({
        toolbarPosition: "bottom",
        toolbarLabels: "icons",
        toolbarButtons: '{"order":["b"],"hidden":["c",1]}',
      }),
    ).toEqual({
      position: "bottom",
      labels: "icons",
      buttons: { order: ["b"], hidden: ["c"] },
    });
    expect(readButtonLayout("not json", KEY_ITEM_IDS)).toEqual({
      order: [],
      hidden: KEY_ITEM_IDS,
    });
  });

  it("orders saved buttons first and keeps new ones at the end", () => {
    const layout = { order: ["c", "a"], hidden: ["d"] };
    expect(arrangeButtons(items, layout).map((i) => i.id)).toEqual([
      "c",
      "a",
      "b",
      "d",
    ]);
    expect(visibleButtons(items, layout).map((i) => i.id)).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  it("counts what fits, saving room for the More menu", () => {
    expect(countFittingButtons([10, 10, 10], 30, 8)).toBe(3);
    expect(countFittingButtons([10, 10, 10], 29, 8)).toBe(2);
    expect(countFittingButtons([10, 10, 10], 5, 8)).toBe(0);
  });

  it("counts the gap between buttons", () => {
    // 3 buttons and 2 gaps of 2 make 34, so 30 no longer fits them all.
    expect(countFittingButtons([10, 10, 10], 34, 8, 2)).toBe(3);
    expect(countFittingButtons([10, 10, 10], 30, 8, 2)).toBe(1);
  });
});
