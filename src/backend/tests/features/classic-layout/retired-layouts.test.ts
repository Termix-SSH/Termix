import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TestSqliteDatabase } from "../../database/repositories/test-support.js";
import { PluginSettingsRepository } from "../../../database/repositories/plugin-settings-repository.js";
import { SettingsRepository } from "../../../database/repositories/settings-repository.js";
import { UiPreferenceRepository } from "../../../database/repositories/ui-preference-repository.js";
import { UserPreferenceRepository } from "../../../database/repositories/user-preference-repository.js";
import {
  MOVED_MARKER,
  moveRetiredLayoutPrefs,
  type RetiredLayoutRepositories,
} from "../../../features/classic-layout/retired-layouts.js";

function prefs(overrides: Record<string, Record<string, unknown>>): string {
  return JSON.stringify({ version: 1, preset: "balanced", overrides });
}

describe("moveRetiredLayoutPrefs", () => {
  let adapter: TestSqliteDatabase;
  let repos: RetiredLayoutRepositories;

  beforeEach(async () => {
    adapter = new TestSqliteDatabase();
    const context = await adapter.connect();
    repos = {
      settings: new SettingsRepository(context),
      userPreferences: new UserPreferenceRepository(context),
      uiPreferences: new UiPreferenceRepository(context),
      pluginSettings: new PluginSettingsRepository(context),
    };
    await adapter.exec(`
      INSERT INTO users (id, username, password_hash) VALUES
        ('alice', 'alice', 'h'), ('bob', 'bob', 'h'),
        ('carol', 'carol', 'h'), ('dave', 'dave', 'h');
      INSERT INTO user_preferences (user_id, layout_id) VALUES
        ('alice', 'host'), ('carol', 'simple'), ('dave', 'classic');
      INSERT INTO plugins (id, name, version, manifest_json) VALUES
        ('classic-layout', 'Classic', '1.0.0', '{}'),
        ('host-layout', 'Host', '1.0.0', '{}'),
        ('original-layout', 'Original', '1.0.0', '{}');
      INSERT INTO settings (key, value) VALUES ('ui.layout', 'original');
    `);
    const hostGrid = { dashboardGrid: ["hp_1:0:0:4:3"], clickAction: "files" };
    await repos.uiPreferences.upsert(
      "alice",
      prefs({
        "host-layout": hostGrid,
        "classic-layout": { dashboardGrid: ["old"], railPinsSet: true },
        "original-layout": { hostTools: "never" },
      }),
    );
    await repos.uiPreferences.upsert(
      "bob",
      prefs({ "original-layout": { hostTools: "only", other: 1 } }),
    );
    await repos.uiPreferences.upsert(
      "carol",
      prefs({ "host-layout": { dashboardGrid: ["x"] } }),
    );
    await repos.uiPreferences.upsert(
      "dave",
      prefs({ "host-layout": { dashboardGrid: ["y"] } }),
    );
    await repos.pluginSettings.set(
      "original-layout",
      "user",
      "bob",
      "hostRows",
      '"two"',
    );
    await repos.pluginSettings.set(
      "original-layout",
      "user",
      "alice",
      "hostRows",
      '"one"',
    );
  });

  afterEach(async () => {
    await adapter.close();
  });

  async function overrides(userId: string) {
    const row = await repos.uiPreferences.findByUserId(userId);
    return JSON.parse(row!.data).overrides;
  }

  it("copies the chosen old layout's preferences onto the one shell", async () => {
    expect(await moveRetiredLayoutPrefs(repos)).toBe(3);

    const alice = await overrides("alice");
    expect(alice["classic-layout"]).toEqual({
      dashboardGrid: ["hp_1:0:0:4:3"],
      clickAction: "files",
      railPinsSet: true,
    });
    expect(alice["host-layout"]).toEqual({
      dashboardGrid: ["hp_1:0:0:4:3"],
      clickAction: "files",
    });

    expect((await overrides("bob"))["classic-layout"]).toEqual({
      hostTools: "only",
    });
    expect(
      await repos.pluginSettings.get(
        "classic-layout",
        "user",
        "bob",
        "hostRows",
      ),
    ).toMatchObject({ value: '"two"' });
    expect(
      await repos.pluginSettings.get(
        "classic-layout",
        "user",
        "alice",
        "hostRows",
      ),
    ).toBeNull();
    expect(
      await repos.pluginSettings.get(
        "original-layout",
        "user",
        "bob",
        "hostRows",
      ),
    ).toMatchObject({ value: '"two"' });
  });

  it("leaves users of Simple, Wall or this shell alone", async () => {
    await moveRetiredLayoutPrefs(repos);
    expect((await overrides("carol"))["classic-layout"]).toBeUndefined();
    expect((await overrides("dave"))["classic-layout"]).toBeUndefined();
  });

  it("runs once", async () => {
    await moveRetiredLayoutPrefs(repos);
    expect(await repos.settings.get(MOVED_MARKER)).not.toBeNull();
    await repos.uiPreferences.upsert(
      "bob",
      prefs({ "original-layout": { hostTools: "never" } }),
    );
    expect(await moveRetiredLayoutPrefs(repos)).toBe(0);
    expect((await overrides("bob"))["classic-layout"]).toBeUndefined();
  });

  it("skips rows it cannot read", async () => {
    await adapter.exec(
      `UPDATE ui_preferences SET data = 'not json' WHERE user_id = 'bob'`,
    );
    expect(await moveRetiredLayoutPrefs(repos)).toBe(2);
    expect(await repos.uiPreferences.findByUserId("bob")).toMatchObject({
      data: "not json",
    });
  });
});
