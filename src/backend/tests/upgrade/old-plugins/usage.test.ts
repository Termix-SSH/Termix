/**
 * Whether an old plugin was used. The two fixtures come from real 26.12.1
 * full images: one installed with every plugin on and never touched, and
 * the golden set with records for every plugin that stores data. The first
 * must bring nothing back, the second every plugin it has records for.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  describeReasons,
  restoreGroup,
  restoreOrder,
  usageReasons,
  withDependencies,
  type OldManifest,
  type OldPluginFacts,
} from "../../../upgrade/old-plugins/usage.js";

interface FixturePlugin {
  id: string;
  manifest: OldManifest & {
    contributes?: OldManifest["contributes"] & { layouts?: unknown[] };
  };
  tables: OldPluginFacts["tables"];
  settings: OldPluginFacts["settings"];
  kv: OldPluginFacts["kv"];
  files: string[];
}

interface Fixture {
  hostAuthTypes: string[];
  hostOverrides: string[];
  plugins: FixturePlugin[];
  expectUsed?: string[];
}

const here = path.dirname(fileURLToPath(import.meta.url));
function load(name: string): Fixture {
  return JSON.parse(
    fs.readFileSync(
      path.join(here, "../../fixtures/old-plugins", name),
      "utf8",
    ),
  ) as Fixture;
}

function decideAll(fixture: Fixture) {
  const reasons = new Map(
    fixture.plugins.map((plugin) => [
      plugin.id,
      usageReasons({
        ...plugin,
        hostAuthTypes: new Set(fixture.hostAuthTypes),
        hostOverrides: new Set(fixture.hostOverrides),
        env: {},
      }),
    ]),
  );
  return withDependencies(
    reasons,
    new Map(fixture.plugins.map((plugin) => [plugin.id, plugin.manifest])),
  );
}

const used = (decided: Map<string, unknown[]>) =>
  [...decided].filter(([, list]) => list.length > 0).map(([id]) => id);

function facts(overrides: Partial<OldPluginFacts> = {}): OldPluginFacts {
  return {
    id: "notes",
    manifest: {},
    tables: [],
    settings: [],
    kv: [],
    files: [],
    hostAuthTypes: new Set(),
    hostOverrides: new Set(),
    env: {},
    ...overrides,
  };
}

describe("old plugins on a real 26.12.1 install", () => {
  it("brings nothing back from a full install nobody used", () => {
    const fixture = load("untouched-26.12.1.json");
    expect(fixture.plugins.length).toBeGreaterThan(55);
    expect(used(decideAll(fixture))).toEqual([]);
  });

  const golden = load("golden-26.12.1.json");
  const decided = decideAll(golden);
  it.each(golden.expectUsed ?? [])(
    "brings back %s, which the golden set has records for",
    (id) => {
      expect(decided.get(id)?.length ?? 0).toBeGreaterThan(0);
    },
  );

  const untouched = load("untouched-26.12.1.json");
  const capable = (plugin: FixturePlugin, capability: string) =>
    (plugin.manifest.capabilities ?? []).includes(capability);
  const firstField = (plugin: FixturePlugin) => {
    const settings = plugin.manifest.contributes?.settings;
    for (const [scope, fields] of [
      ["admin", settings?.admin],
      ["user", settings?.user],
      ["host", settings?.host?.fields],
    ] as const) {
      const field = (fields ?? []).find((f) => typeof f.key === "string");
      if (field) return { scope, field };
    }
    return null;
  };
  const storing = untouched.plugins.filter(
    (plugin) =>
      !plugin.manifest.contributes?.layouts &&
      (plugin.tables.length > 0 ||
        firstField(plugin) !== null ||
        capable(plugin, "kv:own") ||
        capable(plugin, "secrets:own")),
  );

  it("covers every plugin that stores data", () => {
    expect(storing.length).toBeGreaterThan(50);
  });

  it.each(storing.map((plugin) => plugin.id))(
    "counts %s as used once a person stored something, and not before",
    (id) => {
      const plugin = storing.find((p) => p.id === id)!;
      const base: OldPluginFacts = {
        id,
        manifest: plugin.manifest,
        tables: plugin.tables,
        settings: plugin.settings,
        kv: plugin.kv,
        files: plugin.files,
        hostAuthTypes: new Set(),
        hostOverrides: new Set(),
        env: {},
      };
      expect(usageReasons(base)).toEqual([]);

      const changes: Array<Partial<OldPluginFacts>> = [];
      const table = plugin.tables[0];
      if (table) {
        changes.push({
          tables: plugin.tables.map((t) =>
            t.name === table.name
              ? { ...t, rows: (t.rows ?? 0) + 1, userRows: 1 }
              : t,
          ),
        });
      }
      const setting = firstField(plugin);
      if (setting) {
        changes.push({
          settings: [
            ...plugin.settings.filter(
              (row) =>
                !(row.scope === setting.scope && row.key === setting.field.key),
            ),
            {
              scope: setting.scope,
              key: setting.field.key!,
              value: JSON.stringify(
                setting.field.default === "person" ? "other" : "person",
              ),
              encrypted: false,
            },
          ],
        });
      }
      if (capable(plugin, "kv:own"))
        changes.push({ kv: [...plugin.kv, { key: "person:1", value: "1" }] });
      if (capable(plugin, "secrets:own"))
        changes.push({
          settings: [
            ...plugin.settings,
            { scope: "secret", key: "k", value: "x", encrypted: true },
          ],
        });
      expect(changes.length).toBeGreaterThan(0);
      for (const change of changes) {
        expect(usageReasons({ ...base, ...change }).length).toBeGreaterThan(0);
      }
    },
  );
});

describe("usageReasons", () => {
  it("counts rows in any of its tables", () => {
    expect(
      usageReasons(facts({ tables: [{ name: "p_notes_notes", rows: 2 }] })),
    ).toEqual([{ kind: "table", detail: "p_notes_notes" }]);
    expect(
      usageReasons(facts({ tables: [{ name: "p_notes_notes", rows: 0 }] })),
    ).toEqual([]);
  });

  it("counts a table it could not count", () => {
    expect(
      usageReasons(facts({ tables: [{ name: "p_notes_notes", rows: null }] })),
    ).toHaveLength(1);
  });

  it("ignores starter rows until a person changes them", () => {
    const seeded = { name: "p_session_recording_rules", rows: 8, userRows: 0 };
    expect(
      usageReasons(facts({ id: "session-recording", tables: [seeded] })),
    ).toEqual([]);
    expect(
      usageReasons(
        facts({
          id: "session-recording",
          tables: [{ ...seeded, userRows: 1 }],
        }),
      ),
    ).toHaveLength(1);
    expect(
      usageReasons(
        facts({ id: "session-recording", tables: [{ ...seeded, rows: 7 }] }),
      ),
    ).toHaveLength(1);
  });

  it("counts settings changed from the default, never ones left alone", () => {
    const manifest: OldManifest = {
      contributes: {
        settings: {
          admin: [{ key: "limit", default: 5 }],
          user: [{ key: "side", default: "right" }],
          host: { fields: [{ key: "enabled", default: true }] },
        },
      },
    };
    const row = (scope: string, key: string, value: string) => ({
      scope,
      key,
      value,
      encrypted: false,
    });
    expect(
      usageReasons(
        facts({
          manifest,
          settings: [
            row("admin", "limit", "5"),
            row("user", "side", '"right"'),
            row("host", "enabled", "true"),
          ],
        }),
      ),
    ).toEqual([]);
    expect(
      usageReasons(facts({ manifest, settings: [row("admin", "limit", "9")] })),
    ).toEqual([{ kind: "setting", detail: "admin:limit" }]);
    expect(
      usageReasons(
        facts({ manifest, settings: [row("host", "enabled", "false")] }),
      ),
    ).toEqual([{ kind: "setting", detail: "host:enabled" }]);
  });

  it("counts an empty value for an unknown key as nothing", () => {
    expect(
      usageReasons(
        facts({
          settings: [
            { scope: "admin", key: "gone", value: "", encrypted: false },
            { scope: "admin", key: "list", value: "[]", encrypted: false },
          ],
        }),
      ),
    ).toEqual([]);
    expect(
      usageReasons(
        facts({
          settings: [
            { scope: "admin", key: "gone", value: '"x"', encrypted: false },
          ],
        }),
      ),
    ).toHaveLength(1);
  });

  it("counts sealed settings and saved secrets", () => {
    expect(
      usageReasons(
        facts({
          settings: [
            { scope: "admin", key: "token", value: "x", encrypted: true },
            { scope: "secret", key: "source:1", value: "x", encrypted: true },
          ],
        }),
      ).map((r) => r.kind),
    ).toEqual(["setting", "secret"]);
  });

  it("counts stored data but not what the plugin writes on its own", () => {
    expect(
      usageReasons(
        facts({
          id: "dns",
          kv: [
            { key: "daily:last", value: '"2026-12-11"' },
            { key: "empty", value: "{}" },
          ],
        }),
      ),
    ).toEqual([]);
    expect(
      usageReasons(facts({ kv: [{ key: "zone:1", value: '{"a":1}' }] })),
    ).toEqual([{ kind: "kv", detail: "zone:1" }]);
  });

  it("counts hosts that log in through it or changed its defaults", () => {
    const manifest: OldManifest = {
      contributes: { auth: { sshAuthTypes: ["opkssh"] } },
    };
    expect(
      usageReasons(
        facts({
          id: "opkssh",
          manifest,
          hostAuthTypes: new Set(["password", "opkssh"]),
          hostOverrides: new Set(["opkssh"]),
        }),
      ),
    ).toEqual([
      { kind: "hosts", detail: "opkssh" },
      { kind: "hosts", detail: "defaults" },
    ]);
    expect(
      usageReasons(
        facts({ id: "opkssh", manifest, hostAuthTypes: new Set(["key"]) }),
      ),
    ).toEqual([]);
  });

  it("counts files in its data folder except its own beat file", () => {
    expect(usageReasons(facts({ id: "uptime", files: ["beats.bin"] }))).toEqual(
      [],
    );
    expect(
      usageReasons(facts({ id: "backups", files: ["restic/config"] })),
    ).toEqual([{ kind: "files", detail: "restic/config" }]);
  });

  it("counts an environment variable the admin set for it", () => {
    const manifest: OldManifest = { env: [{ name: "VAULT_ADDR" }] };
    expect(
      usageReasons(facts({ manifest, env: { VAULT_ADDR: "https://v" } })),
    ).toEqual([{ kind: "env", detail: "VAULT_ADDR" }]);
    expect(usageReasons(facts({ manifest, env: { VAULT_ADDR: " " } }))).toEqual(
      [],
    );
  });
});

describe("withDependencies", () => {
  it("brings back what a used plugin needs, through every level", () => {
    const manifests = new Map<string, OldManifest>([
      ["fleets", { dependencies: { automations: "^1" } }],
      ["automations", { dependencies: { ai: "^1" } }],
      ["ai", {}],
      ["notes", {}],
    ]);
    const out = withDependencies(
      new Map([
        ["fleets", [{ kind: "table" as const, detail: "p_fleets_fleets" }]],
        ["automations", []],
        ["ai", []],
        ["notes", []],
      ]),
      manifests,
    );
    expect(out.get("automations")).toEqual([
      { kind: "dependency", detail: "fleets" },
    ]);
    expect(out.get("ai")).toEqual([
      { kind: "dependency", detail: "automations" },
    ]);
    expect(out.get("notes")).toEqual([]);
  });

  it("leaves dependencies that are not old plugins alone", () => {
    const out = withDependencies(
      new Map([["fleets", [{ kind: "table" as const, detail: "t" }]]]),
      new Map([["fleets", { dependencies: { "ssh-terminal": "^1" } }]]),
    );
    expect([...out.keys()]).toEqual(["fleets"]);
  });
});

describe("restore order", () => {
  const manifests = new Map<string, OldManifest>([
    ["ldap", { contributes: { auth: { loginMethods: ["ldap"] } } }],
    ["opkssh", { contributes: { auth: { sshAuthTypes: ["opkssh"] } } }],
    ["login-security", { capabilities: ["auth:policy"] }],
    ["notes", {}],
    ["fleets", { dependencies: { automations: "^1" } }],
    ["automations", {}],
  ]);

  it("puts login plugins first, then access ones", () => {
    expect(restoreGroup(manifests.get("ldap")!)).toBe(0);
    expect(restoreGroup(manifests.get("opkssh")!)).toBe(1);
    expect(restoreGroup(manifests.get("login-security")!)).toBe(1);
    expect(restoreGroup({})).toBe(2);
  });

  it("orders by group, then puts dependencies before what needs them", () => {
    expect(
      restoreOrder(
        ["notes", "fleets", "opkssh", "automations", "ldap", "login-security"],
        manifests,
      ),
    ).toEqual([
      "ldap",
      "login-security",
      "opkssh",
      "automations",
      "fleets",
      "notes",
    ]);
  });

  it("survives a dependency loop", () => {
    const loop = new Map<string, OldManifest>([
      ["a", { dependencies: { b: "1" } }],
      ["b", { dependencies: { a: "1" } }],
    ]);
    expect(restoreOrder(["a", "b"], loop).sort()).toEqual(["a", "b"]);
  });
});

describe("describeReasons", () => {
  it("says nothing was used, or the first few reasons", () => {
    expect(describeReasons([])).toBe("nothing stored, nothing changed");
    expect(
      describeReasons([
        { kind: "table", detail: "p_a" },
        { kind: "setting", detail: "admin:x" },
        { kind: "kv", detail: "k" },
        { kind: "files", detail: "f" },
        { kind: "env", detail: "E" },
        { kind: "dependency", detail: "b" },
      ]),
    ).toBe(
      "rows in p_a, changed setting admin:x, stored data k, files in its data folder f, and 2 more",
    );
  });
});
