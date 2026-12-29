import { describe, expect, it } from "vitest";
import type { PluginSettingsField } from "@/api/plugins-api";
import {
  applyListEdits,
  asList,
  diffLists,
  editList,
  itemKey,
} from "@/plugin-host/settings-list-edits";

const fields: PluginSettingsField[] = [
  { key: "hosts", type: "list" },
  { key: "paths", type: "multiselect" },
  { key: "apps", type: "json" },
  { key: "address", type: "string" },
];

describe("list edits", () => {
  it("compares object items with their keys in any order", () => {
    expect(itemKey({ b: 1, a: { d: 2, c: 3 } })).toBe(
      itemKey({ a: { c: 3, d: 2 }, b: 1 }),
    );
    expect(itemKey("a")).not.toBe(itemKey(["a"]));
  });

  it("adds only what is not there and removes every equal item", () => {
    expect(
      editList(["a", "b", "c", "b"], { add: ["d", "a", "d"], remove: ["b"] }),
    ).toEqual(["a", "c", "d"]);
    expect(editList(["a"], { add: ["a"], remove: ["x"] })).toEqual(["a"]);
    expect(
      editList([{ app: "x", path: "a/b" }], {
        add: [{ path: "a/b", app: "x" }, { app: "y" }],
      }),
    ).toEqual([{ app: "x", path: "a/b" }, { app: "y" }]);
  });

  it("reads a value now as a list", () => {
    const list = fields[0];
    const json = fields[2];
    expect(asList(list, undefined)).toEqual([]);
    expect(asList(json, null)).toEqual([]);
    expect(asList(list, " a \n\n b\r\n")).toEqual(["a", "b"]);
    expect(asList(json, "a\nb")).toBeNull();
    expect(asList(json, { a: 1 })).toBeNull();
  });

  it("refuses an edit of a field that holds no list", () => {
    expect(
      applyListEdits(
        fields,
        { apps: { a: 1 }, hosts: ["a"] },
        {
          address: { add: ["x"] },
          apps: { add: [1] },
          hosts: { add: ["b"] },
        },
      ),
    ).toEqual({
      errors: { address: "Not a list setting", apps: "Not a list now" },
    });
    expect(
      applyListEdits(fields, { hosts: "a\nb" }, { hosts: { remove: ["a"] } }),
    ).toEqual({ values: { hosts: ["b"] } });
  });

  it("tells what changes between two lists", () => {
    expect(diffLists(["a", "b", "c"], ["a", "c", "d"])).toEqual({
      added: ["d"],
      removed: ["b"],
      kept: 2,
    });
    expect(diffLists([], [])).toEqual({ added: [], removed: [], kept: 0 });
  });
});
