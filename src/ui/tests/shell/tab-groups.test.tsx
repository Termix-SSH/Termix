import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "@/types/ui-types";

const tab = (id: string, group?: string) =>
  ({ id, type: "terminal", label: id, group }) as Tab;

describe("tab groups", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it("keeps a group's tabs side by side where its first one is", async () => {
    const { clusterGroups, groupNames } = await import("@/shell/tab-groups");
    const list = [tab("a"), tab("b", "prod"), tab("c"), tab("d", "prod")];
    expect(clusterGroups(list).map((t) => t.id)).toEqual(["a", "b", "d", "c"]);
    const tidy = clusterGroups(list);
    expect(clusterGroups(tidy)).toBe(tidy);
    expect(groupNames(list)).toEqual(["prod"]);
  });

  it("remembers which groups are folded", async () => {
    localStorage.setItem("termix_foldedGroups", '["lab", 3]');
    const { setGroupFolded, useFoldedGroups } =
      await import("@/shell/tab-groups");
    const { result } = renderHook(() => useFoldedGroups());
    expect([...result.current]).toEqual(["lab"]);
    act(() => setGroupFolded("prod", true));
    act(() => setGroupFolded("lab", false));
    expect([...result.current]).toEqual(["prod"]);
    expect(localStorage.getItem("termix_foldedGroups")).toBe('["prod"]');
  });

  it("starts with nothing folded when the saved value is broken", async () => {
    localStorage.setItem("termix_foldedGroups", "{");
    const { useFoldedGroups } = await import("@/shell/tab-groups");
    const { result } = renderHook(() => useFoldedGroups());
    expect(result.current.size).toBe(0);
  });
});
