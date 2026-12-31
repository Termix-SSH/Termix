import { describe, expect, it } from "vitest";
import type { Host, HostFolder } from "@/types/ui-types";
import type { SmartFolder, SmartRule } from "@/types/smart-folders";
import {
  filtersToRules,
  flatHosts,
  hostMatchesSmart,
  smartFolderNodes,
  type SmartContext,
} from "@/sidebar/smart-folders";
import {
  collectAllFolderPaths,
  collectAllHosts,
  collectOrderableRows,
  collectVisibleRows,
  pathToHost,
} from "@/sidebar/tree/visible-rows";

const host = (id: string, extra: Partial<Host> = {}): Host =>
  ({
    id,
    name: `host-${id}`,
    ip: `10.0.0.${id}`,
    username: "root",
    tags: [],
    online: false,
    status: "offline",
    pin: false,
    enableSsh: true,
    authType: "password",
    ...extra,
  }) as Host;

const web = host("1", {
  tags: ["Prod"],
  online: true,
  status: "online",
  customFields: [{ name: "Rack", value: "A-12" }],
  pluginSettings: { docker: { enableDocker: true } },
});
const db = host("2", { tags: ["prod"], pin: true });

const ctx: SmartContext = {
  authOf: (h) => h.authType,
  protocolsOf: (h) => (h.enableSsh ? ["ssh"] : []),
  switches: { docker: "enableDocker" },
  osOf: (h) => (h.id === "1" ? "ubuntu" : null),
  lastUsedOf: (h) => (h.id === "1" ? Date.parse("2026-12-20T00:00:00Z") : null),
  now: Date.parse("2026-12-23T00:00:00Z"),
};

const matches = (rule: SmartRule, target = web) =>
  hostMatchesSmart(target, { match: "all", rules: [rule] }, ctx);

describe("hostMatchesSmart", () => {
  it("matches each kind of rule", () => {
    expect(matches({ field: "tag", values: ["prod"] })).toBe(true);
    expect(matches({ field: "os", values: ["ubuntu"] })).toBe(true);
    expect(matches({ field: "os", values: ["ubuntu"] }, db)).toBe(false);
    expect(matches({ field: "status", values: ["online"] })).toBe(true);
    expect(matches({ field: "status", values: ["offline"] }, db)).toBe(true);
    expect(matches({ field: "status", values: ["pinned"] }, db)).toBe(true);
    expect(matches({ field: "protocol", values: ["ssh"] })).toBe(true);
    expect(matches({ field: "auth", values: ["key"] })).toBe(false);
    expect(matches({ field: "feature", values: ["docker"] })).toBe(true);
    expect(matches({ field: "feature", values: ["gone"] })).toBe(false);
    expect(matches({ field: "text", values: ["a-1"] })).toBe(true);
    expect(
      matches({ field: "customField", name: "rack", values: ["a-"] }),
    ).toBe(true);
    expect(matches({ field: "customField", name: "rack", values: [] })).toBe(
      true,
    );
    expect(matches({ field: "customField", name: "owner", values: [] })).toBe(
      false,
    );
    expect(matches({ field: "lastUsed", days: 7, older: false })).toBe(true);
    expect(matches({ field: "lastUsed", days: 1, older: false })).toBe(false);
    expect(matches({ field: "lastUsed", days: 7, older: true }, db)).toBe(true);
  });

  it("joins rules with all or any and matches nothing without rules", () => {
    const rules: SmartRule[] = [
      { field: "tag", values: ["prod"] },
      { field: "status", values: ["online"] },
    ];
    expect(hostMatchesSmart(db, { match: "all", rules }, ctx)).toBe(false);
    expect(hostMatchesSmart(db, { match: "any", rules }, ctx)).toBe(true);
    expect(hostMatchesSmart(db, { match: "any", rules: [] }, ctx)).toBe(false);
  });
});

describe("smart folder nodes", () => {
  const child = host("3", { parentHostId: "1", tags: ["prod"] });
  const tree: (Host | HostFolder)[] = [
    {
      name: "Prod",
      path: "Prod",
      children: [{ ...web, childHosts: [child] }, db],
    },
  ];
  const folder: SmartFolder = {
    id: 4,
    syncId: "abc",
    name: "Production",
    rules: { match: "all", rules: [{ field: "tag", values: ["prod"] }] },
  };

  it("lists every match once, flat, and keeps rows stable", () => {
    const flat = flatHosts(tree);
    expect(flat.map((h) => h.id)).toEqual(["1", "3", "2"]);
    expect(flat[0].childHosts).toBeUndefined();
    expect(flatHosts(tree)[0]).toBe(flat[0]);
    const [node] = smartFolderNodes(flat, [folder], ctx);
    expect(node).toMatchObject({ smartId: 4, path: "__smart__:abc" });
    expect(node.children).toHaveLength(3);
  });

  it("stays out of host and folder lists and reordering", () => {
    const [node] = smartFolderNodes(flatHosts(tree), [folder], ctx);
    const all = [node, ...tree];
    expect(collectAllHosts(all).map((h) => h.id)).toEqual(["1", "3", "2"]);
    expect(collectAllFolderPaths(all)).toEqual(["Prod"]);
    expect(collectOrderableRows(all)).toHaveLength(4);
    expect(pathToHost(all, "2")?.folders).toEqual(["Prod"]);
    const open = collectVisibleRows(all, "", new Set(["__smart__:abc"]));
    expect(open[1].parentPath).toBe("__smart__:abc");
    expect(flatHosts(all)).toHaveLength(3);
  });

  it("works with 5,000 hosts", () => {
    const many = Array.from({ length: 5000 }, (_, i) =>
      host(String(i + 10), { tags: i % 2 ? ["prod"] : ["dev"] }),
    );
    const started = performance.now();
    const [node] = smartFolderNodes(many, [folder], ctx);
    expect(node.children).toHaveLength(2500);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("filtersToRules", () => {
  it("turns the sidebar filters and a search into rules", () => {
    expect(
      filtersToRules(
        {
          status: ["online"],
          authType: [],
          protocol: ["ssh"],
          features: [],
          tags: ["prod"],
        },
        " web ",
      ),
    ).toEqual([
      { field: "status", values: ["online"] },
      { field: "protocol", values: ["ssh"] },
      { field: "tag", values: ["prod"] },
      { field: "text", values: ["web"] },
    ]);
  });
});
