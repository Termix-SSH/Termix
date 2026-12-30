import { describe, expect, it } from "vitest";
import type { Host, HostFolder } from "@/types/ui-types";
import { hostTreeSorter } from "@/sidebar/host-sort";
import {
  DEFAULT_FILTERS,
  hostTreeFilter,
  type FilterState,
} from "@/sidebar/panel/host-filters";

const host = (id: string, extra: Partial<Host> = {}) =>
  ({ id, name: `h${id}`, tags: [], ...extra }) as unknown as Host;

const tagged = (tags: string[]): FilterState => ({ ...DEFAULT_FILTERS, tags });
const filter = (filters: FilterState) =>
  hostTreeFilter(filters, {}, (h) => h.authType);
const names = (items: (Host | HostFolder)[]) => items.map((item) => item.name);

describe("hostTreeFilter", () => {
  it("keeps a parent host to reach a sub host that passes", () => {
    const tree: HostFolder = {
      name: "root",
      children: [
        host("1", {
          childHosts: [host("2", { tags: ["web"] }), host("3")],
        }),
        host("4"),
      ],
    };
    const [parent, ...rest] = filter(tagged(["web"]))(tree).children as Host[];
    expect(rest).toEqual([]);
    expect(parent.name).toBe("h1");
    expect(names(parent.childHosts!)).toEqual(["h2"]);
  });

  it("leaves a passing parent without the sub hosts that do not pass", () => {
    const tree: HostFolder = {
      name: "root",
      children: [host("1", { tags: ["web"], childHosts: [host("2")] })],
    };
    const [parent] = filter(tagged(["web"]))(tree).children as Host[];
    expect(parent.childHosts).toBeUndefined();
  });

  it("drops folders with nothing left and does nothing with no filters", () => {
    const tree: HostFolder = {
      name: "root",
      children: [{ name: "f", children: [host("1")] }],
    };
    expect(filter(tagged(["web"]))(tree).children).toEqual([]);
    expect(filter(DEFAULT_FILTERS)(tree)).toBe(tree);
  });
});

/** Rows are memoized by object, so these keep one change to one row. */
describe("sorted and filtered trees", () => {
  it("give back the folders and hosts that did not change", () => {
    const quiet: HostFolder = {
      name: "quiet",
      children: [
        host("1", {
          tags: ["web"],
          childHosts: [host("2", { tags: ["web"] })],
        }),
      ],
    };
    const before = host("3", { tags: ["web"] });
    const busy: HostFolder = { name: "busy", children: [before] };
    const sort = hostTreeSorter("name-asc");
    const keep = filter(tagged(["web"]));
    const first = keep(sort({ name: "root", children: [quiet, busy] }));
    const second = keep(
      sort({
        name: "root",
        children: [
          quiet,
          { ...busy, children: [{ ...before, status: "online" }] },
        ],
      }),
    );
    const folderOf = (tree: HostFolder, name: string) =>
      tree.children.find((child) => child.name === name) as HostFolder;
    expect(folderOf(second, "quiet")).toBe(folderOf(first, "quiet"));
    expect(folderOf(second, "quiet").children[0]).toBe(
      folderOf(first, "quiet").children[0],
    );
    expect(folderOf(second, "busy")).not.toBe(folderOf(first, "busy"));
  });
});
