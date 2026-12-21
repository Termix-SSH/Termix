import type { PluginSettingsRepository } from "../../database/repositories/plugin-settings-repository.js";
import type { SettingsRepository } from "../../database/repositories/settings-repository.js";
import type { UiPreferenceRepository } from "../../database/repositories/ui-preference-repository.js";
import type { UserPreferenceRepository } from "../../database/repositories/user-preference-repository.js";

const CLASSIC = "classic-layout";
export const MOVED_MARKER = "ui.retired_layouts_moved";
const ADMIN_LAYOUT = "ui.layout";

/**
 * Old layouts that were copies of this shell, by layout id. Simple, Wall and
 * community layouts kept nothing the one shell can use.
 */
const SHELL_COPIES: Record<string, string> = {
  original: "original-layout", // plugin-id-ok: retired layout prefs to move
  host: "host-layout", // plugin-id-ok: retired layout prefs to move
  terminal: "terminal-layout", // plugin-id-ok: retired layout prefs to move
};
const PREFERENCE_KEYS = [
  "dashboardGrid",
  "dashboardSlots",
  "hostTools",
  "clickAction",
];
const USER_SETTING_KEYS = ["hostRows"];

export interface RetiredLayoutRepositories {
  settings: SettingsRepository;
  userPreferences: UserPreferenceRepository;
  uiPreferences: UiPreferenceRepository;
  pluginSettings: PluginSettingsRepository;
}

type Overrides = Record<string, Record<string, unknown>>;

function parse(data: string): { overrides?: Overrides } | null {
  try {
    const value: unknown = JSON.parse(data);
    return value && typeof value === "object"
      ? (value as { overrides?: Overrides })
      : null;
  } catch {
    return null;
  }
}

/**
 * Copies what users saved in an old layout that was a copy of this shell
 * (dashboard, host row clicks and tools, host rows) onto the one shell, once.
 * The old rows stay, so going back to 26.12 loses nothing.
 */
export async function moveRetiredLayoutPrefs(
  repos: RetiredLayoutRepositories,
): Promise<number> {
  if ((await repos.settings.get(MOVED_MARKER)) !== null) return 0;

  const adminLayout = await repos.settings.get(ADMIN_LAYOUT);
  const chosen = new Map<string, string>();
  for (const row of await repos.userPreferences.listLayoutChoices()) {
    chosen.set(row.userId, row.layoutId);
  }
  const sourceFor = (userId: string): string | undefined =>
    SHELL_COPIES[chosen.get(userId) ?? adminLayout ?? ""];

  let moved = 0;
  for (const row of await repos.uiPreferences.listAll()) {
    const source = sourceFor(row.userId);
    const prefs = source ? parse(row.data) : null;
    const old = source ? prefs?.overrides?.[source] : undefined;
    if (!prefs || !old) continue;
    const picked = Object.fromEntries(
      PREFERENCE_KEYS.filter((key) => old[key] !== undefined).map((key) => [
        key,
        old[key],
      ]),
    );
    if (Object.keys(picked).length === 0) continue;
    const overrides = prefs.overrides ?? {};
    overrides[CLASSIC] = { ...(overrides[CLASSIC] ?? {}), ...picked };
    await repos.uiPreferences.upsert(
      row.userId,
      JSON.stringify({ ...prefs, overrides }),
    );
    moved++;
  }

  for (const source of new Set(Object.values(SHELL_COPIES))) {
    for (const key of USER_SETTING_KEYS) {
      for (const row of await repos.pluginSettings.listByKey(
        source,
        "user",
        key,
      )) {
        if (!row.scopeId || sourceFor(row.scopeId) !== source) continue;
        await repos.pluginSettings.set(
          CLASSIC,
          "user",
          row.scopeId,
          key,
          row.value,
          row.encrypted,
        );
        moved++;
      }
    }
  }

  await repos.settings.set(MOVED_MARKER, new Date().toISOString());
  return moved;
}
