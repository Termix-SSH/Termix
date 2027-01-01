/**
 * The first start of this version on an older database: which old plugins
 * wait to come back, which stay off, and that it all happens once.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Row {
  id: string;
  name: string;
  version: string;
  state: string;
  source: string;
  manifestJson: string;
  lastError?: string | null;
}

const h = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  plugins: [] as Row[],
  pluginSettings: new Map<
    string,
    Array<{ scope: string; key: string; value: string; encrypted: boolean }>
  >(),
  kv: new Map<string, Array<{ key: string; value: string }>>(),
  tables: new Map<string, Array<{ name: string; rows: number | null }>>(),
  rawRows: [] as Array<{ match: RegExp; rows: unknown[] }>,
  uninstalled: new Set<string>(),
  linked: false,
  dataDir: "",
  updates: [] as Array<{ id: string; change: Record<string, unknown> }>,
  failTables: new Set<string>(),
}));

vi.mock("../../../logging/logger.js", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { pluginLogger: log, systemLogger: log, databaseLogger: log };
});
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentSettingsRepository: () => ({
    get: async (key: string) => h.settings.get(key) ?? null,
    set: async (key: string, value: string) => void h.settings.set(key, value),
    delete: async (key: string) => void h.settings.delete(key),
  }),
  createCurrentPluginRepository: () => ({
    listAll: async () => h.plugins,
    update: async (id: string, change: Record<string, unknown>) => {
      h.updates.push({ id, change });
      const row = h.plugins.find((p) => p.id === id);
      if (row) Object.assign(row, change);
    },
  }),
  createCurrentPluginSettingsRepository: () => ({
    listByPlugin: async (id: string) => h.pluginSettings.get(id) ?? [],
  }),
  createCurrentPluginStorageRepository: () => ({
    listByPlugin: async (id: string) => h.kv.get(id) ?? [],
  }),
}));
vi.mock("../../../plugins/data.js", () => ({
  describePluginTables: async (id: string) => {
    if (h.failTables.has(id)) throw new Error("cannot list tables");
    return (h.tables.get(id) ?? []).map((t) => ({ ...t }));
  },
}));
vi.mock("../../../crypto/migration/raw-rows.js", () => ({
  selectRows: async (query: { queryChunks?: unknown[] }) => {
    const text = JSON.stringify(query);
    return h.rawRows.find((r) => r.match.test(text))?.rows ?? [];
  },
}));
vi.mock("../../../plugins/manage.js", () => ({
  isLinkedDesktop: async () => h.linked,
  readUninstalled: async () => h.uninstalled,
}));
vi.mock("../../../plugins/paths.js", () => ({
  getPluginDataDir: (id: string) => path.join(h.dataDir, "plugin-data", id),
}));
vi.mock("../../../database/db/dialect.js", () => ({
  resolveDatabaseDialect: () => "sqlite",
}));
vi.mock("../../../upgrade/before-upgrade.js", () => ({
  upgradedFrom: () => "26.12",
}));

const { decideOldPlugins, listDataFiles } =
  await import("../../../upgrade/old-plugins/decide.js");
const { OLD_PLUGINS_KEY, readRecord } =
  await import("../../../upgrade/old-plugins/record.js");

function plugin(
  id: string,
  manifest: Record<string, unknown> = {},
  extra: Partial<Row> = {},
): Row {
  return {
    id,
    name: id[0].toUpperCase() + id.slice(1),
    version: "1.0.0",
    state: "enabled",
    source: "bundled",
    manifestJson: JSON.stringify({ id, ...manifest }),
    ...extra,
  };
}

beforeEach(() => {
  h.settings.clear();
  h.plugins = [];
  h.pluginSettings.clear();
  h.kv.clear();
  h.tables.clear();
  h.rawRows = [];
  h.uninstalled = new Set();
  h.linked = false;
  h.updates = [];
  h.failTables.clear();
  h.dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "decide-"));
});

afterEach(() => {
  fs.rmSync(h.dataDir, { recursive: true, force: true });
});

describe("decideOldPlugins", () => {
  it("writes an empty record on a fresh install and does nothing else", async () => {
    h.plugins = [plugin("notes")];
    const record = await decideOldPlugins([], { freshInstall: true });
    expect(record?.plugins).toEqual({});
    expect(record?.noticeSent).toBe(true);
    expect(h.updates).toEqual([]);
  });

  it("decides once per database", async () => {
    h.plugins = [plugin("notes")];
    expect(await decideOldPlugins([])).not.toBeNull();
    h.plugins.push(plugin("cron"));
    expect(await decideOldPlugins([])).toBeNull();
    expect(Object.keys((await readRecord())!.plugins)).toEqual(["notes"]);
  });

  it("waits again for plugins that came back but lost their files", async () => {
    h.plugins = [
      plugin("notes"),
      plugin("cron"),
      plugin("git"),
      plugin("dns"),
      plugin("uptime"),
    ];
    for (const id of ["notes", "cron", "git", "dns", "uptime"])
      h.tables.set(id, [{ name: `p_${id}_x`, rows: 1 }]);
    await decideOldPlugins([]);
    const record = (await readRecord())!;
    for (const entry of Object.values(record.plugins)) {
      entry.status = "back";
      entry.attempts = 2;
      entry.error = "old";
    }
    h.settings.set(OLD_PLUGINS_KEY, JSON.stringify(record));
    h.uninstalled = new Set(["dns"]);
    h.plugins.find((row) => row.id === "git")!.state = "disabled";
    const running = [{ id: "cron" }] as unknown as Parameters<
      typeof decideOldPlugins
    >[0];
    expect(await decideOldPlugins(running)).toBeNull();
    const after = (await readRecord())!.plugins;
    expect(after.notes).toMatchObject({ status: "waiting", attempts: 0 });
    expect(after.notes.error).toBeUndefined();
    expect(after.uptime.status).toBe("waiting");
    expect(after.cron.status).toBe("back");
    expect(after.git.status).toBe("back");
    expect(after.dns.status).toBe("back");
  });

  it("leaves a linked desktop's record alone on later starts", async () => {
    h.settings.set(
      OLD_PLUGINS_KEY,
      JSON.stringify({
        version: 1,
        decidedAt: "x",
        fromVersion: "26.12",
        builtIn: [],
        linked: true,
        plugins: {
          notes: {
            id: "notes",
            name: "Notes",
            status: "back",
            used: true,
            reasons: [],
            group: 2,
          },
        },
      }),
    );
    h.plugins = [plugin("notes")];
    expect(await decideOldPlugins([])).toBeNull();
    expect((await readRecord())!.plugins.notes.status).toBe("back");
  });

  it("leaves a linked desktop's plugins to its server", async () => {
    h.linked = true;
    h.plugins = [plugin("notes")];
    h.settings.set("onboarding_plugin_setup_pending", "true");
    const record = await decideOldPlugins([]);
    expect(record?.linked).toBe(true);
    expect(record?.plugins).toEqual({});
    expect(h.settings.has("onboarding_plugin_setup_pending")).toBe(false);
    expect(h.updates).toEqual([]);
  });

  it("keeps used plugins waiting and turns unused ones off", async () => {
    h.plugins = [plugin("notes"), plugin("cron")];
    h.tables.set("notes", [{ name: "p_notes_notes", rows: 3 }]);
    h.tables.set("cron", [{ name: "p_cron_jobs", rows: 0 }]);
    const record = (await decideOldPlugins([]))!;
    expect(record.fromVersion).toBe("26.12");
    expect(record.plugins.notes).toMatchObject({
      status: "waiting",
      used: true,
      version: "1.0.0",
      group: 2,
      reasons: [{ kind: "table", detail: "p_notes_notes" }],
    });
    expect(record.plugins.cron).toMatchObject({ status: "off", used: false });
    expect(h.updates).toEqual([
      { id: "cron", change: { state: "disabled", lastError: null } },
    ]);
    expect(
      JSON.parse(h.settings.get(OLD_PLUGINS_KEY)!).plugins.notes.status,
    ).toBe("waiting");
  });

  it("only looks at plugins that were on and are not running now", async () => {
    h.plugins = [
      plugin("notes"),
      plugin("cron", {}, { state: "disabled" }),
      plugin("git", {}, { state: "failed" }),
      plugin("dns", {}, { state: "blocked" }),
      plugin("uptime"),
      plugin("samba"),
      plugin("snippets"),
    ];
    h.uninstalled = new Set(["samba"]);
    const loaded = [{ id: "uptime" }, { id: "snippets" }] as never[];
    const record = (await decideOldPlugins(loaded))!;
    expect(Object.keys(record.plugins).sort()).toEqual(["dns", "git", "notes"]);
  });

  it("lists features built in now that were plugins, not ones already moved", async () => {
    h.plugins = [
      plugin("snippets"),
      plugin("tunnels", {}, { source: "builtin" }),
      plugin("notes"),
      plugin("opkssh", { contributes: { auth: { sshAuthTypes: ["opkssh"] } } }),
    ];
    const record = (await decideOldPlugins([]))!;
    expect([...record.builtIn].sort()).toEqual(["opkssh", "snippets"]);
    expect(record.plugins.snippets).toBeUndefined();
    expect(record.plugins.opkssh).toBeUndefined();
  });

  it("never brings back Vault or Step CA for hosts that still say vault or stepca", async () => {
    h.plugins = [
      plugin("vault", { contributes: { auth: { sshAuthTypes: ["vault"] } } }),
      plugin("step-ca", {
        contributes: { auth: { sshAuthTypes: ["stepca"] } },
      }),
    ];
    h.rawRows = [
      {
        match: /auth_type/,
        rows: [{ t: "vault" }, { t: "stepca" }],
      },
    ];
    const record = (await decideOldPlugins([]))!;
    expect([...record.builtIn].sort()).toEqual(["step-ca", "vault"]);
    expect(record.plugins.vault).toBeUndefined();
    expect(record.plugins["step-ca"]).toBeUndefined();
  });

  it("never brings back Secret Sources for hosts with references", async () => {
    h.plugins = [
      plugin("secret-sources", {
        contributes: { auth: { secretSchemes: ["op", "bw", "vault"] } },
      }),
    ];
    const record = (await decideOldPlugins([]))!;
    expect(record.builtIn).toEqual(["secret-sources"]);
    expect(record.plugins["secret-sources"]).toBeUndefined();
  });

  it("marks retired layouts and never turns them on", async () => {
    h.plugins = [
      plugin("original-layout", {
        capabilities: ["ui:layout"],
        contributes: { layouts: [{ id: "original" }] },
      }),
    ];
    const record = (await decideOldPlugins([]))!;
    expect(record.plugins["original-layout"]).toMatchObject({
      status: "retired",
      used: false,
    });
    expect(h.updates).toEqual([]);
  });

  it("leaves the old Workspaces off, its data is in the built in one", async () => {
    h.plugins = [plugin("workspaces")];
    h.tables.set("workspaces", [{ name: "p_workspaces_items", rows: 4 }]);
    const record = (await decideOldPlugins([]))!;
    expect(record.plugins.workspaces.status).toBe("retired");
    expect(h.updates).toEqual([]);
  });

  it("brings back what a used plugin depends on", async () => {
    h.plugins = [
      plugin("fleets", { dependencies: { automations: "^1.0.0" } }),
      plugin("automations"),
    ];
    h.tables.set("fleets", [{ name: "p_fleets_fleets", rows: 1 }]);
    const record = (await decideOldPlugins([]))!;
    expect(record.plugins.automations).toMatchObject({
      status: "waiting",
      reasons: [{ kind: "dependency", detail: "fleets" }],
    });
  });

  it("counts a plugin it could not read as used", async () => {
    h.plugins = [plugin("notes")];
    h.failTables.add("notes");
    const record = (await decideOldPlugins([]))!;
    expect(record.plugins.notes.status).toBe("waiting");
  });

  it("puts login plugins in the first group", async () => {
    h.plugins = [
      plugin("radius", { contributes: { auth: { loginMethods: ["radius"] } } }),
    ];
    h.settings.set("x", "y");
    h.tables.set("radius", [{ name: "p_radius_servers", rows: 1 }]);
    const record = (await decideOldPlugins([]))!;
    expect(record.plugins.radius.group).toBe(0);
  });

  it("counts hosts that log in through a plugin and changed defaults", async () => {
    h.plugins = [
      plugin("kerberos", {
        contributes: { auth: { sshAuthTypes: ["kerberos"] } },
      }),
      plugin("ansible"),
    ];
    h.rawRows = [
      { match: /auth_type/, rows: [{ t: "kerberos" }, { t: null }] },
      {
        match: /default_overrides/,
        rows: [
          { o: JSON.stringify({ ansible: ["node"], notes: [] }) },
          { o: "not json" },
        ],
      },
    ];
    const record = (await decideOldPlugins([]))!;
    expect(record.plugins.kerberos.reasons).toEqual([
      { kind: "hosts", detail: "kerberos" },
    ]);
    expect(record.plugins.ansible.reasons).toEqual([
      { kind: "hosts", detail: "defaults" },
    ]);
  });

  it("counts only person rows in tables a plugin fills itself", async () => {
    h.plugins = [plugin("operations-center")];
    h.tables.set("operations-center", [
      { name: "p_operations_center_rules", rows: 2 },
    ]);
    h.rawRows = [{ match: /updated_by/, rows: [{ count: 0 }] }];
    expect(
      (await decideOldPlugins([]))!.plugins["operations-center"].status,
    ).toBe("off");
  });

  it("counts files in the plugin's data folder", async () => {
    h.plugins = [plugin("backups")];
    const dir = path.join(h.dataDir, "plugin-data", "backups", "repo");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "config"), "x");
    const record = (await decideOldPlugins([]))!;
    expect(record.plugins.backups.reasons).toEqual([
      { kind: "files", detail: "repo/config" },
    ]);
  });
});

describe("listDataFiles", () => {
  it("lists files, skips empty folders and stops at the limit", () => {
    const dir = h.dataDir;
    fs.mkdirSync(path.join(dir, "empty"));
    fs.mkdirSync(path.join(dir, "a"));
    for (const name of ["1", "2", "3"])
      fs.writeFileSync(path.join(dir, "a", name), "x");
    expect(listDataFiles(dir).sort()).toEqual(["a/1", "a/2", "a/3"]);
    expect(listDataFiles(dir, 2)).toHaveLength(2);
    expect(listDataFiles(path.join(dir, "missing"))).toEqual([]);
  });
});
