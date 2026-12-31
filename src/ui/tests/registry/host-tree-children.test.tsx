import { afterEach, describe, expect, it } from "vitest";
import {
  parseHostTreeChildren,
  resetHostTreeChildren,
} from "@/registry/host-tree-children";

afterEach(() => resetHostTreeChildren());
describe("parseHostTreeChildren", () => {
  it("keeps well formed items and drops the rest", () => {
    const parsed = parseHostTreeChildren({
      items: [
        { id: "a", label: "web", tabType: "docker", kind: "container" },
        { id: "b", label: "", tabType: "docker" },
        {
          id: "c",
          label: "db",
          tabType: "docker",
          kind: "toaster",
          state: "on",
        },
        "junk",
        { label: "no id", tabType: "docker" },
      ],
      loading: true,
    });
    expect(parsed?.items.map((item) => item.id)).toEqual(["a", "c"]);
    expect(parsed?.items[1].kind).toBeUndefined();
    expect(parsed?.items[1].state).toBeUndefined();
    expect(parsed?.loading).toBe(true);
  });

  it("returns null for nothing and copies data as plain JSON", () => {
    expect(parseHostTreeChildren(null)).toBeNull();
    const data = { focus: { container: "web" }, fn: () => 1 };
    const parsed = parseHostTreeChildren({
      items: [{ id: "a", label: "web", tabType: "docker", data }],
    });
    expect(parsed?.items[0].data).toEqual({ focus: { container: "web" } });
  });

  it("caps the list length", () => {
    const items = Array.from({ length: 600 }, (_, i) => ({
      id: String(i),
      label: `c${i}`,
      tabType: "docker",
    }));
    expect(parseHostTreeChildren({ items })?.items).toHaveLength(500);
  });
});
