import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  cardGrid,
  grade,
  isNoise,
  lookup,
  parseArgs,
  pluginOfUrl,
  surfacesOf,
  toMarkdown,
  withDependencies,
} from "./lib.mjs";

describe("parseArgs", () => {
  it("needs a server and a choice of plugins", () => {
    expect(() => parseArgs(["--all"])).toThrow(/--url/);
    expect(() => parseArgs(["--url", "http://x"])).toThrow(/--plugin/);
    expect(() => parseArgs(["--start", "--all"])).toThrow(/--local-plugins/);
    expect(() => parseArgs(["--url", "http://x", "--start", "--all"])).toThrow(
      /not both/,
    );
    expect(() => parseArgs(["--url", "http://x", "--nope"])).toThrow(/nope/);
  });

  it("reads one plugin list or all", () => {
    const one = parseArgs([
      "--url",
      "http://x/",
      "--api",
      "http://y/",
      "--plugin",
      "a, b",
    ]);
    expect(one.url).toBe("http://x");
    expect(one.api).toBe("http://y");
    expect(one.plugins).toEqual(["a", "b"]);
    const all = parseArgs(["--start", "--local-plugins", "/p", "--all"]);
    expect(all.all).toBe(true);
    expect(all.localPlugins).toEqual(["/p"]);
  });
});

describe("surfacesOf", () => {
  const locale = { tab: { title: "Power", host: "Docker" }, card: "Card" };
  it("splits pages from host tools and labels them", () => {
    const s = surfacesOf(
      {
        contributes: {
          tabs: [
            { id: "p", titleKey: "tab.title", openFrom: ["rail", "palette"] },
            {
              id: "h",
              titleKey: "tab.host",
              openFrom: ["host-context-menu", "palette"],
            },
            {
              id: "both",
              titleKey: "tab.host",
              openFrom: ["host-context-menu", "rail"],
            },
            { id: "q", titleKey: "missing", openFrom: ["palette"] },
          ],
          dashboardCards: [{ id: "c", titleKey: "card" }],
          settings: { user: [{ key: "x" }], host: { fields: [] } },
        },
      },
      locale,
    );
    expect(s.pages).toEqual([
      { id: "p", label: "Power" },
      { id: "both", label: "Docker" },
      { id: "q", label: "q" },
    ]);
    expect(s.hostTools).toEqual([
      { id: "h", label: "Docker" },
      { id: "both", label: "Docker" },
    ]);
    expect(s.cards).toEqual([{ id: "c", label: "Card" }]);
    expect(s.settings).toBe(true);
    expect(s.hostSettings).toBe(true);
  });

  it("has nothing for an empty plugin", () => {
    expect(surfacesOf({}, null)).toEqual({
      pages: [],
      hostTools: [],
      cards: [],
      settings: false,
      hostSettings: false,
    });
  });

  it("reads flat and nested keys", () => {
    expect(lookup({ "a.b": "flat" }, "a.b")).toBe("flat");
    expect(lookup({ a: { b: "deep" } }, "a.b")).toBe("deep");
    expect(lookup({ a: {} }, "a.b")).toBeNull();
    expect(lookup(null, "a")).toBeNull();
  });
});

describe("pluginOfUrl", () => {
  it("finds the plugin in asset and route paths", () => {
    expect(pluginOfUrl("http://h/plugin-assets/docker/frontend.js")).toBe(
      "docker",
    );
    expect(pluginOfUrl("http://h/plugin-api/wake-on-lan/status")).toBe(
      "wake-on-lan",
    );
    expect(pluginOfUrl("http://h/plugins/acme-ssl/state")).toBe("acme-ssl");
    expect(pluginOfUrl("http://h/users/me")).toBeNull();
    expect(pluginOfUrl("")).toBeNull();
  });

  it("ignores page noise", () => {
    expect(isNoise("ResizeObserver loop limit exceeded")).toBe(true);
    expect(isNoise("TypeError: x is undefined")).toBe(false);
  });
});

describe("grade", () => {
  it("works with clean surfaces", () => {
    expect(
      grade({
        state: "active",
        surfaces: [{ kind: "page", label: "A", outcome: "drew" }],
      }),
    ).toEqual({ verdict: "works", reasons: [] });
  });

  it("has small flaws for errors on a drawn surface", () => {
    const r = grade({
      state: "active",
      surfaces: [
        {
          kind: "page",
          label: "A",
          outcome: "drew",
          errors: ["console: boom"],
          failed: ["500 /plugin-api/a/x"],
        },
      ],
    });
    expect(r.verdict).toBe("small flaws");
    expect(r.reasons).toHaveLength(2);
  });

  it("is broken when it does not start or a view fails", () => {
    expect(grade({ state: "failed", lastError: "x" }).verdict).toBe("broken");
    expect(grade({ state: "active", needsUpdate: true }).verdict).toBe(
      "broken",
    );
    for (const outcome of ["crashed", "not-responding", "placeholder"]) {
      expect(
        grade({
          state: "active",
          surfaces: [{ kind: "tool", label: "T", outcome }],
        }).verdict,
      ).toBe("broken");
    }
  });

  it("does not call a view the running plugin turned off broken", () => {
    const r = grade({
      state: "active",
      surfaces: [
        {
          kind: "cards",
          label: "C",
          outcome: "placeholder",
          status: "missing",
        },
      ],
    });
    expect(r.verdict).toBe("small flaws");
    expect(r.reasons).toEqual(["cards C: not offered right now"]);
  });

  it("records a skipped surface as incomplete", () => {
    expect(
      grade({
        state: "active",
        surfaces: [{ kind: "tool", label: "T", outcome: "skipped" }],
      }).verdict,
    ).toBe("small flaws");
  });
});

describe("report", () => {
  it("writes a table with counts", () => {
    const md = toMarkdown([
      {
        id: "b",
        verdict: "broken",
        reasons: ["a|b"],
        surfaces: [{ kind: "page", outcome: "crashed" }],
      },
      { id: "a", verdict: "works", reasons: [], surfaces: [] },
    ]);
    expect(md).toContain("2 plugins: 1 work, 0 with small flaws, 1 broken.");
    expect(md.indexOf("| a |")).toBeLessThan(md.indexOf("| b |"));
    expect(md).toContain("a/b");
  });

  it("lays cards out two to a row", () => {
    expect(cardGrid([{ id: "x" }, { id: "y" }, { id: "z" }])).toEqual([
      "check_0|x|0|0|6|300||",
      "check_1|y|6|0|6|300||",
      "check_2|z|0|320|6|300||",
    ]);
  });
});

describe("withDependencies", () => {
  it("stages what a plugin needs, once", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-check-"));
    const make = (id: string, dependencies?: unknown) => {
      fs.mkdirSync(path.join(dir, id));
      fs.writeFileSync(
        path.join(dir, id, "manifest.json"),
        JSON.stringify({ id, dependencies }),
      );
      return [id, path.join(dir, id)] as const;
    };
    const builds = new Map([
      make("web", { tunnels: "^1.0.0" }),
      make("tunnels", { web: "^1.0.0" }),
      make("other", [{ service: "x" }]),
    ]);
    expect(withDependencies(["web"], builds).sort()).toEqual([
      "tunnels",
      "web",
    ]);
    expect(withDependencies(["other", "gone"], builds)).toEqual(["other"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
