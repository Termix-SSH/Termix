// Per plugin options, channels, changelogs, data and developer mode.

import { isBuiltInFeatureId } from "../../features/list.js";
import fs from "node:fs";
import path from "node:path";
import {
  deactivatePlugin,
  getPluginRuntime,
  registerLoadedPlugins,
} from "../index.js";
import { getPluginDataDir } from "../paths.js";
import { type PluginChannel } from "../registry-index.js";
import {
  parseChangelog,
  parseReleaseNotes,
  type ChangelogRelease,
  type ReleaseNotes,
} from "@termix-ssh/plugin-sdk/changelog";
import {
  DEVELOPER_MODE_KEY,
  PluginManageError,
  assertNotBuiltIn,
  channelOf,
  repos,
  serialized,
} from "./common.js";
import { applyPin } from "./install.js";
import { grantDeclared, recordState } from "./state.js";
import { clearUploads } from "./upload.js";

export function setPluginOptions(
  pluginId: string,
  options: {
    autoUpdate?: boolean;
    pinned?: boolean;
    channel?: PluginChannel;
  },
): Promise<{
  autoUpdate: boolean;
  pinnedVersion: string | null;
  channel: PluginChannel;
}> {
  return serialized(async () => {
    assertNotBuiltIn(pluginId);
    const { createCurrentPluginRepository } = await repos();
    const repository = createCurrentPluginRepository();
    const record = await repository.findById(pluginId);
    if (!record) {
      throw new PluginManageError("Plugin not found", 404, "NOT_FOUND");
    }
    const live = getPluginRuntime().loader.get(pluginId);
    const pinnedVersion =
      options.pinned === undefined
        ? record.pinnedVersion
        : options.pinned
          ? (live?.manifest.version ?? record.version)
          : null;
    const updated = await repository.update(pluginId, {
      autoUpdate: options.autoUpdate,
      pinnedVersion,
      channel: options.channel,
    });
    await applyPin(pluginId, pinnedVersion);
    return {
      autoUpdate: Boolean(updated?.autoUpdate),
      pinnedVersion: updated?.pinnedVersion ?? null,
      channel: channelOf(updated),
    };
  });
}

/**
 * Moves every installed plugin to one channel. Going back to stable never
 * downgrades: a plugin on a beta stays there until a stable release passes it.
 * Built-in features ship with core and follow no channel.
 */
export function setAllPluginChannels(
  channel: PluginChannel,
): Promise<{ changed: string[] }> {
  return serialized(async () => {
    const { createCurrentPluginRepository } = await repos();
    const repository = createCurrentPluginRepository();
    const changed: string[] = [];
    for (const record of await repository.listAll()) {
      if (isBuiltInFeatureId(record.id) || channelOf(record) === channel) {
        continue;
      }
      await repository.update(record.id, { channel });
      changed.push(record.id);
    }
    return { changed };
  });
}

export const MAX_CHANGELOG_BYTES = 512 * 1024;

/** A registry version's Markdown notes, parsed. Undefined when empty. */
export function readReleaseNotes(
  markdown: string | undefined,
): ReleaseNotes | undefined {
  if (!markdown) return undefined;
  const { summary, changes } = parseReleaseNotes(markdown);
  if (!summary && changes.length === 0) return undefined;
  return { ...(summary ? { summary } : {}), changes };
}

/**
 * The releases in an installed plugin's CHANGELOG.md, newest first. Empty when
 * the plugin ships none or it cannot be read.
 */
export async function getPluginChangelog(
  pluginId: string,
): Promise<ChangelogRelease[]> {
  const plugin = getPluginRuntime().loader.get(pluginId);
  if (!plugin) {
    throw new PluginManageError("Plugin not found", 404, "NOT_FOUND");
  }
  const file = path.join(plugin.dir, "CHANGELOG.md");
  try {
    const stat = await fs.promises.stat(file);
    if (!stat.isFile() || stat.size > MAX_CHANGELOG_BYTES) return [];
    return parseChangelog(await fs.promises.readFile(file, "utf8")).changelog
      .releases;
  } catch {
    return [];
  }
}

export async function directorySize(dir: string): Promise<number> {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await directorySize(full);
    else if (entry.isFile()) {
      total += (await fs.promises.stat(full).catch(() => null))?.size ?? 0;
    }
  }
  return total;
}

export interface PluginDataSummary {
  tables: Array<{ name: string; rows: number | null }>;
  kvKeys: number;
  settings: { admin: number; user: number; host: number; secret: number };
  migrations: Array<{ id: string; appliedAt: string | null }>;
  grants: Array<{
    capability: string;
    source: string;
    grantedAt: string | null;
  }>;
  filesBytes: number;
}

export async function getPluginDataSummary(
  pluginId: string,
): Promise<PluginDataSummary> {
  const {
    createCurrentPluginRepository,
    createCurrentPluginStorageRepository,
    createCurrentPluginSettingsRepository,
    createCurrentPluginMigrationRepository,
    createCurrentPluginPermissionGrantRepository,
  } = await repos();
  if (!(await createCurrentPluginRepository().findById(pluginId))) {
    throw new PluginManageError("Plugin not found", 404, "NOT_FOUND");
  }
  const { describePluginTables } = await import("../data.js");
  const knownPluginIds = getPluginRuntime()
    .loader.list()
    .map((plugin) => plugin.id);

  const [tables, kvKeys, settings, migrations, grants, filesBytes] =
    await Promise.all([
      describePluginTables(pluginId, { knownPluginIds }),
      createCurrentPluginStorageRepository().countKeys(pluginId),
      createCurrentPluginSettingsRepository().countByScope(pluginId),
      createCurrentPluginMigrationRepository().listByPlugin(pluginId),
      createCurrentPluginPermissionGrantRepository().listByPlugin(pluginId),
      directorySize(getPluginDataDir(pluginId)),
    ]);

  return {
    tables,
    kvKeys,
    settings,
    migrations: migrations.map((row) => ({
      id: row.migrationId,
      appliedAt: row.appliedAt ?? null,
    })),
    grants: grants.map((grant) => ({
      capability: grant.capability,
      source: grant.source,
      grantedAt: grant.grantedAt ?? null,
    })),
    filesBytes,
  };
}

/** Clears a plugin's data and leaves it installed but switched off. */
export function deletePluginData(
  pluginId: string,
  userId: string | null,
): Promise<{ tables: string[]; kvKeys: number; migrations: number }> {
  return serialized(async () => {
    assertNotBuiltIn(pluginId);
    const { loader } = getPluginRuntime();
    const live = loader.get(pluginId);
    if (live) {
      await recordState(pluginId, "disabled", null);
      await deactivatePlugin(pluginId);
    }
    const { removePluginData } = await import("../data.js");
    const removed = await removePluginData(pluginId, {
      knownPluginIds: loader.list().map((plugin) => plugin.id),
    });
    await fs.promises.rm(getPluginDataDir(pluginId), {
      recursive: true,
      force: true,
    });
    // Grants went with the data. A bundled plugin gets them straight back.
    if (live) {
      await registerLoadedPlugins([live]);
      await grantDeclared(live, userId);
    }
    return removed;
  });
}

export async function getDeveloperMode(): Promise<boolean> {
  const { createCurrentSettingsRepository } = await repos();
  return (
    (await createCurrentSettingsRepository().get(DEVELOPER_MODE_KEY)) === "true"
  );
}

export async function setDeveloperMode(enabled: boolean): Promise<boolean> {
  const { createCurrentSettingsRepository } = await repos();
  await createCurrentSettingsRepository().set(
    DEVELOPER_MODE_KEY,
    enabled ? "true" : "false",
  );
  if (!enabled) await clearUploads();
  return enabled;
}
