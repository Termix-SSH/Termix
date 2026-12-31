/**
 * A built-in feature that takes over a plugin's row remembers, once, that the
 * plugin was off or missing, so the feature can stay off after the upgrade.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoadedPlugin } from "../../plugins/loaded.js";

const db = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(),
  settings: new Map<string, string>(),
  updates: 0,
}));

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentPluginRepository: () => ({
    listAll: async () => [...db.rows.values()],
    findById: async (id: string) => db.rows.get(id) ?? null,
    update: async (id: string, input: Record<string, unknown>) => {
      db.updates += 1;
      const row = db.rows.get(id)!;
      Object.assign(row, input);
      return row;
    },
    create: async (input: Record<string, unknown>) => {
      db.rows.set(String(input.id), { ...input });
    },
  }),
  createCurrentSettingsRepository: () => ({
    get: async (key: string) => db.settings.get(key) ?? null,
    set: async (key: string, value: string) => void db.settings.set(key, value),
    delete: async (key: string) => void db.settings.delete(key),
  }),
  createCurrentPluginPermissionGrantRepository: () => ({
    listAll: async () => [],
    revoke: async () => {},
    grant: async () => {},
  }),
}));
vi.mock("../../plugins/signers.js", () => ({
  noteSignerChanges: async () => {},
}));

const { registerLoadedPlugins } = await import("../../plugins/activation.js");
const { pluginWasOff, clearPluginWasOff } =
  await import("../../features/prior-state.js");

function builtin(id: string): LoadedPlugin {
  return {
    id,
    source: "builtin",
    state: "loaded",
    manifest: { id, name: id, version: "1.0.0", capabilities: [] },
  } as unknown as LoadedPlugin;
}

function row(id: string, state: string, source = "bundled") {
  db.rows.set(id, { id, state, source, name: id, version: "1.3.0" });
}

beforeEach(() => {
  db.rows.clear();
  db.settings.clear();
});

describe("plugin state before a feature was built in", () => {
  it("marks a plugin the admin had turned off, and turns the row on", async () => {
    row("sso", "disabled");
    await registerLoadedPlugins([builtin("sso")]);
    expect(await pluginWasOff("sso")).toBe(true);
    expect(db.rows.get("sso")).toMatchObject({
      state: "enabled",
      source: "builtin",
    });
  });

  it("marks a plugin that was never installed on an existing server", async () => {
    await registerLoadedPlugins([builtin("sso")]);
    expect(await pluginWasOff("sso")).toBe(true);
  });

  it("leaves no mark when the plugin was on", async () => {
    row("sso", "enabled");
    await registerLoadedPlugins([builtin("sso")]);
    expect(await pluginWasOff("sso")).toBe(false);
  });

  it("counts a plugin that failed or was blocked as on", async () => {
    row("sso", "failed");
    row("ldap", "blocked");
    await registerLoadedPlugins([builtin("sso"), builtin("ldap")]);
    expect(await pluginWasOff("sso")).toBe(false);
    expect(await pluginWasOff("ldap")).toBe(false);
  });

  it("marks only once, so a later restart does not undo the admin's choice", async () => {
    row("sso", "disabled");
    await registerLoadedPlugins([builtin("sso")]);
    await clearPluginWasOff("sso");
    await registerLoadedPlugins([builtin("sso")]);
    expect(await pluginWasOff("sso")).toBe(false);
  });

  it("writes a row only when what is on disk changed", async () => {
    await registerLoadedPlugins([builtin("snippets")]);
    db.updates = 0;
    await registerLoadedPlugins([builtin("snippets")]);
    expect(db.updates).toBe(0);
    const edited = builtin("snippets");
    edited.manifest.description = "Edited, same version";
    await registerLoadedPlugins([edited]);
    expect(db.updates).toBe(1);
    expect(db.rows.get("snippets")?.manifestJson).toContain("Edited");
  });

  it("ignores features that do not ask for it", async () => {
    row("snippets", "disabled");
    await registerLoadedPlugins([builtin("snippets")]);
    expect(await pluginWasOff("snippets")).toBe(false);
    expect(db.rows.get("snippets")).toMatchObject({ state: "enabled" });
  });
});
