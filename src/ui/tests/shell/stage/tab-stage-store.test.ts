import { describe, expect, it } from "vitest";
import { createTabStageStore } from "@/shell/stage/tab-stage-store";

describe("tab stage store", () => {
  it("gives a tab a box nothing inside can scroll", () => {
    const node = createTabStageStore().getNode("settings", false);
    expect(node.style.overflow).toBe("clip");
  });

  it("keeps one box per tab", () => {
    const store = createTabStageStore();
    expect(store.getNode("a", false)).toBe(store.getNode("a", false));
    expect(store.getNode("a", false)).not.toBe(store.getNode("b", false));
  });
});
