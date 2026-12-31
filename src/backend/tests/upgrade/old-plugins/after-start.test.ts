/**
 * What runs once the first start of this version went well, what the admin
 * page reads and what the login screen is told, plus the record itself.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OldPluginEntry,
  OldPluginsRecord,
} from "../../../upgrade/old-plugins/record.js";

const h = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  alerts: [] as unknown[],
  restoreStarted: 0,
  cleanupStarted: [] as string[],
  failSet: false,
}));

vi.mock("../../../logging/logger.js", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { pluginLogger: log, systemLogger: log, databaseLogger: log };
});
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentSettingsRepository: () => ({
    get: async (key: string) => h.settings.get(key) ?? null,
    set: async (key: string, value: string) => {
      if (h.failSet) throw new Error("database is locked");
      h.settings.set(key, value);
    },
  }),
}));
vi.mock("../../../notify/core-notify.js", () => ({
  sendCoreAlert: async (alert: unknown) => void h.alerts.push(alert),
}));
vi.mock("../../../features/list.js", () => ({
  getBuiltInFeature: (id: string) =>
    ["snippets", "tunnels"].includes(id)
      ? { manifest: { name: id === "snippets" ? "Snippets" : "Tunnels" } }
      : undefined,
}));
vi.mock("../../../plugins/registry-index.js", () => ({
  PROVENANCE_SUFFIX: ".provenance.json",
}));
vi.mock("../../../upgrade/before-upgrade.js", () => ({
  COPY_KEEP_DAYS: 30,
  LAST_VERSION_KEY: "termix_last_version",
  startCopyCleanup: (dir: string) => void h.cleanupStarted.push(dir),
}));
vi.mock("../../../upgrade/old-plugins/restore.js", () => ({
  dataDir: () => process.env.DATA_DIR,
  startOldPluginRestore: () => void h.restoreStarted++,
}));

const {
  afterGoodStart,
  afterUpdateView,
  loginPluginsAfterUpdate,
  removeBuiltInCopies,
} = await import("../../../upgrade/old-plugins/index.js");
const { OLD_PLUGINS_KEY, readRecord, updateRecord, writeRecord } =
  await import("../../../upgrade/old-plugins/record.js");

let dataDir: string;
const pluginsDir = () => path.join(dataDir, "plugins");

function entry(
  id: string,
  extra: Partial<OldPluginEntry> = {},
): OldPluginEntry {
  return {
    id,
    name: id.toUpperCase(),
    status: "waiting",
    used: true,
    reasons: [],
    group: 2,
    ...extra,
  };
}

function record(extra: Partial<OldPluginsRecord> = {}): OldPluginsRecord {
  return {
    version: 1,
    decidedAt: "2026-12-12T00:00:00.000Z",
    fromVersion: "26.12",
    builtIn: [],
    plugins: {},
    ...extra,
  };
}

beforeEach(() => {
  h.settings.clear();
  h.alerts = [];
  h.restoreStarted = 0;
  h.cleanupStarted = [];
  h.failSet = false;
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "after-start-"));
  process.env.DATA_DIR = dataDir;
  process.env.VERSION = "27.1.0";
});

afterEach(() => {
  delete process.env.DATA_DIR;
  delete process.env.VERSION;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe("record", () => {
  it("reads nothing from a missing or broken record", async () => {
    expect(await readRecord()).toBeNull();
    h.settings.set(OLD_PLUGINS_KEY, "{not json");
    expect(await readRecord()).toBeNull();
    h.settings.set(OLD_PLUGINS_KEY, '{"version":1}');
    expect(await readRecord()).toBeNull();
    expect(await updateRecord(() => {})).toBeNull();
  });

  it("applies changes one at a time so none is lost", async () => {
    await writeRecord(record({ plugins: { a: entry("a"), b: entry("b") } }));
    await Promise.all([
      updateRecord((r) => void (r.plugins.a.status = "back")),
      updateRecord((r) => void (r.plugins.b.status = "failed")),
    ]);
    const after = (await readRecord())!;
    expect(after.plugins.a.status).toBe("back");
    expect(after.plugins.b.status).toBe("failed");
  });

  it("keeps going after a change that threw", async () => {
    await writeRecord(record({ plugins: { a: entry("a") } }));
    await expect(
      updateRecord(() => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await updateRecord((r) => void (r.plugins.a.status = "back"));
    expect((await readRecord())!.plugins.a.status).toBe("back");
  });
});

describe("removeBuiltInCopies", () => {
  it("removes the plugin copies of built-in features and leaves the rest", () => {
    fs.mkdirSync(path.join(pluginsDir(), ".unpacked", "snippets"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(pluginsDir(), "tunnels"), { recursive: true });
    for (const name of [
      "snippets.tmxplug",
      "snippets.tmxplug.sig",
      "snippets.tmxplug.provenance.json",
      "notes.tmxplug",
    ])
      fs.writeFileSync(path.join(pluginsDir(), name), "x");
    fs.mkdirSync(path.join(dataDir, "plugin-data", "snippets"), {
      recursive: true,
    });

    const removed = removeBuiltInCopies(["snippets", "tunnels", "notes"]);
    expect(removed.sort()).toEqual([
      "snippets",
      "snippets.tmxplug",
      "snippets.tmxplug.provenance.json",
      "snippets.tmxplug.sig",
      "tunnels",
    ]);
    expect(fs.readdirSync(pluginsDir()).sort()).toEqual([
      ".unpacked",
      "notes.tmxplug",
    ]);
    expect(fs.existsSync(path.join(dataDir, "plugin-data", "snippets"))).toBe(
      true,
    );
  });
});

describe("afterGoodStart", () => {
  it("marks the version and starts the copy cleanup even with no record", async () => {
    await afterGoodStart();
    expect(h.settings.get("termix_last_version")).toBe("27.1.0");
    expect(h.cleanupStarted).toEqual([dataDir]);
    expect(h.restoreStarted).toBe(0);
  });

  it("does not mark an unknown version", async () => {
    process.env.VERSION = "unknown";
    await afterGoodStart();
    expect(h.settings.has("termix_last_version")).toBe(false);
  });

  it("keeps the old packages for 30 days, so going back to 26.12 has them", async () => {
    const unpacked = path.join(pluginsDir(), ".unpacked", "snippets");
    fs.mkdirSync(unpacked, { recursive: true });
    fs.writeFileSync(path.join(pluginsDir(), "snippets.tmxplug"), "x");
    const decidedAt = new Date(Date.now() - 29 * 86_400_000).toISOString();
    await writeRecord(record({ decidedAt, builtIn: ["snippets"] }));
    await afterGoodStart();
    expect(fs.existsSync(path.join(pluginsDir(), "snippets.tmxplug"))).toBe(
      true,
    );
    expect(fs.existsSync(unpacked)).toBe(false);
    const after = (await readRecord())!;
    expect(after.noticeSent).toBe(true);
    expect(after.builtInFilesRemoved).toBeUndefined();

    await updateRecord((r) => {
      r.decidedAt = new Date(Date.now() - 31 * 86_400_000).toISOString();
    });
    await afterGoodStart();
    expect(fs.existsSync(path.join(pluginsDir(), "snippets.tmxplug"))).toBe(
      false,
    );
    expect((await readRecord())!.builtInFilesRemoved).toBe(true);
    expect(h.alerts).toHaveLength(1);
  });

  it("tidies, tells the admins once and starts the restore", async () => {
    fs.mkdirSync(pluginsDir(), { recursive: true });
    fs.writeFileSync(path.join(pluginsDir(), "snippets.tmxplug"), "x");
    await writeRecord(
      record({
        decidedAt: "2026-10-01T00:00:00.000Z",
        builtIn: ["snippets"],
        plugins: {
          notes: entry("notes"),
          cron: entry("cron", { status: "off", used: false }),
        },
      }),
    );
    await afterGoodStart();
    expect(fs.existsSync(path.join(pluginsDir(), "snippets.tmxplug"))).toBe(
      false,
    );
    expect(h.alerts).toHaveLength(1);
    expect(h.alerts[0]).toMatchObject({
      audience: "admins",
      link: { tab: "plugins" },
      dedupeKey: "plugins-after-update",
    });
    expect(h.restoreStarted).toBe(1);
    expect(await readRecord()).toMatchObject({
      noticeSent: true,
      builtInFilesRemoved: true,
    });

    await afterGoodStart();
    expect(h.alerts).toHaveLength(1);
    expect(h.restoreStarted).toBe(2);
  });

  it("takes over a plugin a later version built in after it came back", async () => {
    fs.mkdirSync(path.join(pluginsDir(), ".unpacked", "tunnels"), {
      recursive: true,
    });
    for (const file of [
      "tunnels.tmxplug",
      "tunnels.tmxplug.sig",
      "notes.tmxplug",
    ])
      fs.writeFileSync(path.join(pluginsDir(), file), "x");
    await writeRecord(
      record({
        builtIn: ["snippets"],
        builtInFilesRemoved: true,
        noticeSent: true,
        plugins: {
          tunnels: entry("tunnels", { status: "back" }),
          notes: entry("notes", { status: "back" }),
        },
      }),
    );
    await afterGoodStart();
    expect(fs.readdirSync(pluginsDir()).sort()).toEqual([
      ".unpacked",
      "notes.tmxplug",
    ]);
    expect(fs.readdirSync(path.join(pluginsDir(), ".unpacked"))).toEqual([]);
    const after = (await readRecord())!;
    expect(after.builtIn).toEqual(["snippets", "tunnels"]);
    expect(Object.keys(after.plugins)).toEqual(["notes"]);
  });

  it("tells nobody when nothing changed for plugins", async () => {
    await writeRecord(record());
    await afterGoodStart();
    expect(h.alerts).toEqual([]);
  });

  it("leaves a linked desktop alone", async () => {
    await writeRecord(record({ linked: true, plugins: { a: entry("a") } }));
    await afterGoodStart();
    expect(h.alerts).toEqual([]);
    expect(h.restoreStarted).toBe(0);
  });

  it("never throws", async () => {
    h.failSet = true;
    await expect(afterGoodStart()).resolves.toBeUndefined();
  });
});

describe("afterUpdateView", () => {
  it("is null when the server never updated or has nothing to show", async () => {
    expect(await afterUpdateView()).toBeNull();
    await writeRecord(record());
    expect(await afterUpdateView()).toBeNull();
    await writeRecord(record({ linked: true, builtIn: ["snippets"] }));
    expect(await afterUpdateView()).toBeNull();
  });

  it("lists built-in features by name and plugins login first", async () => {
    await writeRecord(
      record({
        builtIn: ["snippets", "tunnels"],
        plugins: {
          notes: entry("notes"),
          ldap: entry("ldap", { group: 0 }),
          cron: entry("cron"),
        },
      }),
    );
    fs.writeFileSync(path.join(dataDir, "termix-old-plugins.tar"), "x");
    const view = (await afterUpdateView())!;
    expect(view.builtIn).toEqual([
      { id: "snippets", name: "Snippets" },
      { id: "tunnels", name: "Tunnels" },
    ]);
    expect(view.plugins.map((p) => p.id)).toEqual(["ldap", "cron", "notes"]);
    expect(view.offlineFile).toBe("termix-old-plugins.tar");
    expect(view.fromVersion).toBe("26.12");
  });
});

describe("loginPluginsAfterUpdate", () => {
  it("lists used login plugins still waiting or failed", async () => {
    expect(await loginPluginsAfterUpdate()).toEqual([]);
    await writeRecord(
      record({
        plugins: {
          ldap: entry("ldap", { group: 0 }),
          sso2: entry("sso2", { group: 0, status: "failed" }),
          back: entry("back", { group: 0, status: "back" }),
          off: entry("off", { group: 0, status: "off", used: false }),
          notes: entry("notes"),
        },
      }),
    );
    expect(await loginPluginsAfterUpdate()).toEqual([
      { name: "LDAP", failed: false },
      { name: "SSO2", failed: true },
    ]);
  });
});
