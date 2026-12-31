import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

type Api = Record<string, unknown> & {
  deprecations?: Deprecation[];
};
type Deprecation = {
  id: string;
  deprecated: string;
  removeAfter?: string;
  reason: string;
  replacement?: string;
};
type Item = { id: string; kind: string; before?: string; after?: string };

type Comments = { ctx: Record<string, string>; app: Record<string, string> };

const require = createRequire(import.meta.url);
const { renderApiDoc } = require("./lib/plugin-api-doc.cjs") as {
  renderApiDoc: (api: Api, comments: Comments) => string;
};
const stable = require("./stable-api.cjs") as {
  PROMISED: Record<string, string[]>;
  SECTIONS: string[];
  build: (
    saved: Api | null,
    current: Api,
    today?: Date,
    force?: boolean,
  ) => Api;
  compare: (
    saved: Api,
    current: Api,
    today?: Date,
  ) => { breaking: Item[]; stale: Item[] };
  deprecationAllows: (entry: Deprecation | undefined, today?: Date) => boolean;
  deprecationProblems: (deprecations: unknown) => string[];
  DOC: string;
  generate: (comments?: Comments) => Api;
  load: () => Api;
};

const DAY = new Date("2027-03-01T00:00:00Z");

function api(ctx: Record<string, string>, deprecations: Deprecation[] = []) {
  return { deprecations, ctx } as Api;
}

describe("stable-api.json", () => {
  it("matches what the SDK, kit and bridge offer now", () => {
    const saved = stable.load();
    expect(stable.deprecationProblems(saved.deprecations)).toEqual([]);
    const comments: Comments = { ctx: {}, app: {} };
    const current = stable.generate(comments);
    const { breaking, stale } = stable.compare(saved, current);
    // Removed or changed without a deprecation: put the entry back, or add a
    // deprecations entry (6 months out, or a security reason).
    expect(breaking.map((item) => `${item.kind} ${item.id}`)).toEqual([]);
    // Anything else just needs: node scripts/stable-api.cjs --write
    expect(stale.map((item) => `${item.kind} ${item.id}`)).toEqual([]);
    // PLUGIN-API.md is the same list for people: --write makes it too.
    expect(readFileSync(stable.DOC, "utf8")).toBe(
      renderApiDoc(current, comments),
    );
  }, 60_000);

  it("covers the calls plugins use most", () => {
    const saved = stable.load() as Record<string, Record<string, string>>;
    for (const id of [
      "http.router",
      "rbac.require",
      "hosts.checkAccess",
      "ssh.exec",
      "db.define",
      "services.provide",
      "notify.send",
      "system.publishHttpChallenge",
    ]) {
      expect(saved.ctx[id], id).toBeTruthy();
    }
    for (const id of [
      "registerTab",
      "registerSlotContribution",
      "invokeAction",
    ]) {
      expect(saved.app[id], id).toBeTruthy();
    }
    expect(saved.ui.Button).toMatch(/^value: /);
    expect(saved.bridge["call.http"]).toBeTruthy();
    expect(saved.bridge["shellEvent.state"]).toBeTruthy();
    expect(saved.themeTokens["--background"]).toBe("color");
    expect(Object.keys(saved.services)).toContain("sessions.live");
    expect(Object.keys(saved.slots)).toContain("tab.menu");
    for (const section of stable.SECTIONS) {
      expect(Object.keys(saved[section]).length, section).toBeGreaterThan(0);
    }
  });

  it("lists every promised id once and sorted", () => {
    for (const [section, ids] of Object.entries(stable.PROMISED)) {
      expect([...new Set(ids)].sort(), section).toEqual(ids);
    }
  });
});

describe("compare", () => {
  it("lets additions through as a stale file only", () => {
    const result = stable.compare(
      api({ a: "() => void" }),
      api({ a: "() => void", b: "string" }),
      DAY,
    );
    expect(result.breaking).toEqual([]);
    expect(result.stale.map((item) => item.id)).toEqual(["ctx:b"]);
  });

  it("fails a removal without a deprecation", () => {
    const result = stable.compare(
      api({ a: "x", b: "y" }),
      api({ a: "x" }),
      DAY,
    );
    expect(result.breaking).toEqual([
      { id: "ctx:b", kind: "removed", before: "y", after: undefined },
    ]);
  });

  it("fails a shape change without a deprecation", () => {
    const result = stable.compare(
      api({ a: "(id: number) => void" }),
      api({ a: "(id: string) => void" }),
      DAY,
    );
    expect(result.breaking.map((item) => item.kind)).toEqual(["changed"]);
  });

  it("fails a removal before the deprecation date", () => {
    const deprecations = [
      {
        id: "ctx:b",
        deprecated: "2027-01-01",
        removeAfter: "2027-07-01",
        reason: "Use ctx:a",
      },
    ];
    const result = stable.compare(
      api({ a: "x", b: "y" }, deprecations),
      api({ a: "x" }),
      DAY,
    );
    expect(result.breaking.map((item) => item.id)).toEqual(["ctx:b"]);
  });

  it("allows a removal once 6 months of notice have passed", () => {
    const deprecations = [
      {
        id: "ctx:b",
        deprecated: "2026-08-01",
        removeAfter: "2027-02-01",
        reason: "Use ctx:a",
      },
    ];
    const result = stable.compare(
      api({ a: "x", b: "y" }, deprecations),
      api({ a: "x" }),
      DAY,
    );
    expect(result.breaking).toEqual([]);
    expect(result.stale.map((item) => item.id)).toEqual(["ctx:b"]);
  });

  it("refuses notice shorter than 6 months", () => {
    const deprecations = [
      {
        id: "ctx:b",
        deprecated: "2026-12-01",
        removeAfter: "2027-02-01",
        reason: "Use ctx:a",
      },
    ];
    const result = stable.compare(
      api({ a: "x", b: "y" }, deprecations),
      api({ a: "x" }),
      DAY,
    );
    expect(result.breaking.map((item) => item.id)).toEqual(["ctx:b"]);
  });

  it("allows a security change at once", () => {
    const deprecations = [
      { id: "ctx:a", deprecated: "2027-02-28", reason: "Security fix" },
    ];
    const result = stable.compare(
      api({ a: "x" }, deprecations),
      api({ a: "z" }),
      DAY,
    );
    expect(result.breaking).toEqual([]);
  });
});

describe("deprecations", () => {
  it("checks the 6 month rule on its own", () => {
    const base = { id: "ctx:a", reason: "Moved" };
    expect(
      stable.deprecationAllows(
        { ...base, deprecated: "2026-09-01", removeAfter: "2027-03-01" },
        DAY,
      ),
    ).toBe(true);
    expect(
      stable.deprecationAllows(
        { ...base, deprecated: "2026-09-02", removeAfter: "2027-03-01" },
        DAY,
      ),
    ).toBe(false);
    expect(
      stable.deprecationAllows({ ...base, deprecated: "2026-01-01" }, DAY),
    ).toBe(false);
    expect(stable.deprecationAllows(undefined, DAY)).toBe(false);
  });

  it("reports badly formed entries", () => {
    expect(stable.deprecationProblems("x")).toEqual([
      "deprecations must be a list",
    ]);
    expect(
      stable.deprecationProblems([
        { id: "nope", deprecated: "soon", removeAfter: "1/2/27", reason: "" },
        { id: "other:x", deprecated: "2027-01-01", reason: "r" },
        null,
      ]),
    ).toEqual([
      'deprecations[0].id must look like "ctx:hosts.list"',
      "deprecations[0].deprecated must be a YYYY-MM-DD date",
      "deprecations[0].removeAfter must be a YYYY-MM-DD date",
      "deprecations[0].reason is required",
      "deprecations[1].id names an unknown section",
      "deprecations[2] must be an object",
    ]);
  });
});

describe("build", () => {
  it("refuses to drop a stable entry without a deprecation", () => {
    expect(() => stable.build(api({ a: "x" }), api({}), DAY)).toThrow(
      /removed ctx:a/,
    );
  });

  it("takes reprinted types with force but never removals", () => {
    const next = stable.build(api({ a: "x" }), api({ a: "y" }), DAY, true);
    expect((next.ctx as Record<string, string>).a).toBe("y");
    expect(() => stable.build(api({ a: "x" }), api({}), DAY, true)).toThrow(
      /removed ctx:a/,
    );
  });

  it("keeps the deprecations list and adds new entries", () => {
    const deprecations = [
      { id: "ctx:a", deprecated: "2026-01-01", reason: "security" },
    ];
    const next = stable.build(
      api({ a: "x" }, deprecations),
      api({ b: "y" }),
      DAY,
    );
    expect(next.deprecations).toEqual(deprecations);
    expect(next.ctx).toEqual({ b: "y" });
    expect(typeof next.$comment).toBe("string");
  });
});
