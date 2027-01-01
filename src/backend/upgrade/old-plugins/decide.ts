/**
 * The first start of this version, once: looks at the plugins an older
 * Termix shipped and ran, keeps the used ones waiting to come back, and
 * turns the unused ones off. Nothing is deleted.
 */

import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { LoadedPlugin } from "../../plugins/loaded.js";
import { isRetiredLookRecord } from "../../plugins/install-checks.js";
import { isBuiltInFeatureId } from "../../features/list.js";
import { getPluginDataDir } from "../../plugins/paths.js";
import {
  resolveDatabaseDialect,
  type DatabaseDialect,
} from "../../database/db/dialect.js";
import type { PluginRecord } from "../../database/repositories/plugin-repository.js";
import { pluginLogger } from "../../logging/logger.js";
import { upgradedFrom } from "../before-upgrade.js";
import { SELF_WRITTEN_ROWS } from "./self-written.js";
import {
  describeReasons,
  restoreGroup,
  usageReasons,
  withDependencies,
  type OldManifest,
  type OldPluginFacts,
  type UsageReason,
} from "./usage.js";
import {
  readRecord,
  updateRecord,
  writeRecord,
  type OldPluginEntry,
  type OldPluginsRecord,
} from "./record.js";
import { getErrorMessage } from "../../utils/error-message.js";

/** Official plugins whose data a built-in feature copies and shows itself. */
const BUILT_IN_NOW: ReadonlySet<string> = new Set(["workspaces"]);

const WAS_ON = new Set(["enabled", "failed", "blocked"]);
const MAX_FILES = 200;

function parseManifest(json: string | null | undefined): OldManifest {
  try {
    const parsed: unknown = json ? JSON.parse(json) : {};
    return parsed && typeof parsed === "object" ? (parsed as OldManifest) : {};
  } catch {
    return {};
  }
}

function quote(dialect: DatabaseDialect, name: string): string {
  return dialect === "mysql" ? "`" + name + "`" : `"${name}"`;
}

async function rows<T>(query: string): Promise<T[]> {
  const { selectRows } = await import("../../crypto/migration/raw-rows.js");
  try {
    return await selectRows<T>(sql.raw(query));
  } catch {
    return [];
  }
}

/** auth_type values any host, credential or protocol login uses. */
async function usedAuthTypes(): Promise<Set<string>> {
  const out = new Set<string>();
  for (const table of ["ssh_data", "ssh_credentials", "host_protocol_auth"]) {
    for (const row of await rows<{ t?: unknown }>(
      `SELECT DISTINCT auth_type AS t FROM ${table}`,
    )) {
      if (typeof row.t === "string" && row.t) out.add(row.t);
    }
  }
  return out;
}

/** Plugin ids some host changed a default for. */
async function hostOverrideIds(): Promise<Set<string>> {
  const out = new Set<string>();
  for (const row of await rows<{ o?: unknown }>(
    "SELECT default_overrides AS o FROM ssh_data WHERE default_overrides IS NOT NULL",
  )) {
    try {
      const parsed: unknown = JSON.parse(String(row.o));
      if (!parsed || typeof parsed !== "object") continue;
      for (const [id, keys] of Object.entries(parsed)) {
        if (Array.isArray(keys) && keys.length > 0) out.add(id);
      }
    } catch {
      // not JSON, skip
    }
  }
  return out;
}

/** Files in a plugin's data folder, relative, empty folders left out. */
export function listDataFiles(dir: string, limit = MAX_FILES): string[] {
  const out: string[] = [];
  const walk = (current: string, prefix: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= limit) return;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(current, entry.name), rel);
      else out.push(rel);
    }
  };
  walk(dir, "");
  return out;
}

async function gatherFacts(
  record: PluginRecord,
  manifest: OldManifest,
  context: {
    dialect: DatabaseDialect;
    knownIds: string[];
    authTypes: Set<string>;
    overrides: Set<string>;
  },
): Promise<OldPluginFacts> {
  const { describePluginTables } = await import("../../plugins/data.js");
  const {
    createCurrentPluginSettingsRepository,
    createCurrentPluginStorageRepository,
  } = await import("../../database/repositories/factory.js");

  // A failure here throws, and the caller counts the plugin as used.
  const tables: OldPluginFacts["tables"] = await describePluginTables(
    record.id,
    { knownPluginIds: context.knownIds, dialect: context.dialect },
  );
  for (const table of tables) {
    const seeded = SELF_WRITTEN_ROWS[table.name];
    if (!seeded) continue;
    const [row] = await rows<Record<string, unknown>>(
      `SELECT COUNT(*) AS count FROM ${quote(context.dialect, table.name)} WHERE ${quote(context.dialect, seeded.userColumn)} IS NOT NULL`,
    );
    // Unknown counts as made by a person.
    table.userRows = row ? Number(row.count ?? row.COUNT ?? 1) : 1;
  }

  const settings = (
    await createCurrentPluginSettingsRepository().listByPlugin(record.id)
  ).map((row) => ({
    scope: row.scope,
    key: row.key,
    value: row.value,
    encrypted: !!row.encrypted,
  }));
  const kv = (
    await createCurrentPluginStorageRepository().listByPlugin(record.id)
  ).map((row) => ({ key: row.key, value: row.value }));

  return {
    id: record.id,
    manifest,
    tables,
    settings,
    kv,
    files: listDataFiles(getPluginDataDir(record.id)),
    hostAuthTypes: context.authTypes,
    hostOverrides: context.overrides,
    env: process.env,
  };
}

/**
 * A plugin that came back but whose files are gone (an older Termix ran in
 * between and removed them) waits to come back again, unless someone turned
 * it off or removed it since. Returns the ids.
 */
async function recheckBroughtBack(loaded: LoadedPlugin[]): Promise<string[]> {
  const { createCurrentPluginRepository } =
    await import("../../database/repositories/factory.js");
  const { readUninstalled } = await import("../../plugins/manage.js");
  const rows = new Map(
    (await createCurrentPluginRepository().listAll()).map(
      (row) => [row.id, row] as const,
    ),
  );
  const loadedIds = new Set(loaded.map((plugin) => plugin.id));
  const uninstalled = await readUninstalled();
  const again: string[] = [];
  await updateRecord((record) => {
    if (record.linked) return;
    for (const entry of Object.values(record.plugins)) {
      const row = rows.get(entry.id);
      if (
        entry.status !== "back" ||
        !row ||
        !WAS_ON.has(row.state) ||
        loadedIds.has(entry.id) ||
        uninstalled.has(entry.id)
      ) {
        continue;
      }
      entry.status = "waiting";
      entry.attempts = 0;
      delete entry.error;
      delete entry.nextTryAt;
      again.push(entry.id);
    }
  });
  if (again.length > 0) {
    pluginLogger.info(
      `Plugins that came back after the update are missing their files, so they come back again: ${again.join(", ")}`,
      { operation: "old_plugins_decide" },
    );
  }
  return again;
}

/**
 * After the record is saved, so a start that is cut off in between knows
 * these were on before.
 */
async function switchOffUnused(record: OldPluginsRecord): Promise<void> {
  if (!record.switchOff) return;
  const { createCurrentPluginRepository } =
    await import("../../database/repositories/factory.js");
  for (const id of record.switchOff) {
    await createCurrentPluginRepository().update(id, {
      state: "disabled",
      lastError: null,
    });
  }
  delete record.switchOff;
  await writeRecord(record);
}

/**
 * Decides once per database. Returns the record, or null when this start
 * has nothing to decide (a record exists already).
 */
export async function decideOldPlugins(
  loaded: LoadedPlugin[],
  options: { freshInstall?: boolean } = {},
): Promise<OldPluginsRecord | null> {
  const earlier = await readRecord();
  if (earlier) {
    await switchOffUnused(earlier);
    await recheckBroughtBack(loaded);
    return null;
  }

  const { createCurrentPluginRepository, createCurrentSettingsRepository } =
    await import("../../database/repositories/factory.js");
  const repository = createCurrentPluginRepository();
  const record: OldPluginsRecord = {
    version: 1,
    decidedAt: new Date().toISOString(),
    fromVersion: upgradedFrom(),
    builtIn: [],
    plugins: {},
  };

  const { isLinkedDesktop, readUninstalled } =
    await import("../../plugins/manage.js");
  if (options.freshInstall) {
    record.noticeSent = true;
    await writeRecord(record);
    return record;
  }
  // The old plugin picker has nothing to offer any more.
  await createCurrentSettingsRepository()
    .delete("onboarding_plugin_setup_pending")
    .catch(() => {});
  if (await isLinkedDesktop()) {
    record.linked = true;
    await writeRecord(record);
    return record;
  }

  const all = await repository.listAll();
  const loadedIds = new Set(loaded.map((plugin) => plugin.id));
  const uninstalled = await readUninstalled();
  record.builtIn = all
    .filter((row) => isBuiltInFeatureId(row.id) && row.source !== "builtin")
    .map((row) => row.id)
    .sort();

  const candidates = all.filter(
    (row) =>
      !isBuiltInFeatureId(row.id) &&
      !loadedIds.has(row.id) &&
      !uninstalled.has(row.id) &&
      WAS_ON.has(row.state),
  );
  const manifests = new Map(
    all.map((row) => [row.id, parseManifest(row.manifestJson)] as const),
  );

  const context = {
    dialect: resolveDatabaseDialect(),
    knownIds: [...new Set([...all.map((row) => row.id), ...loadedIds])],
    authTypes: await usedAuthTypes(),
    overrides: await hostOverrideIds(),
  };
  const reasons = new Map<string, UsageReason[]>();
  for (const row of candidates) {
    if (
      BUILT_IN_NOW.has(row.id) ||
      isRetiredLookRecord(row.id, manifests.get(row.id))
    )
      continue;
    try {
      reasons.set(
        row.id,
        usageReasons(await gatherFacts(row, manifests.get(row.id)!, context)),
      );
    } catch (error) {
      // Could not tell, so it counts as used.
      pluginLogger.warn(`Could not read what ${row.id} stored`, {
        operation: "old_plugins_decide",
        pluginId: row.id,
        error: getErrorMessage(error),
      });
      reasons.set(row.id, [{ kind: "table", detail: "unreadable" }]);
    }
  }
  const decided = withDependencies(reasons, manifests);

  for (const row of candidates) {
    const manifest = manifests.get(row.id) ?? {};
    const list = decided.get(row.id);
    const entry: OldPluginEntry = {
      id: row.id,
      name: row.name || row.id,
      status: "off",
      used: false,
      reasons: list ?? [],
      group: restoreGroup(manifest),
      version: row.version,
    };
    if (!list) {
      entry.status = "retired";
      pluginLogger.info(
        `Termix has what ${row.id} did built in now, so it stays off`,
        { operation: "old_plugins_decide", pluginId: row.id },
      );
    } else if (list.length > 0) {
      entry.status = "waiting";
      entry.used = true;
      pluginLogger.info(
        `${row.id} was used (${describeReasons(list)}), so it comes back`,
        { operation: "old_plugins_decide", pluginId: row.id },
      );
    } else {
      (record.switchOff ??= []).push(row.id);
      pluginLogger.info(
        `${row.id} was on but not used (${describeReasons(list)}), so it stays off`,
        { operation: "old_plugins_decide", pluginId: row.id },
      );
    }
    record.plugins[row.id] = entry;
  }

  await writeRecord(record);
  await switchOffUnused(record);
  const waiting = Object.values(record.plugins).filter((p) => p.used).length;
  pluginLogger.info(
    `Old plugins after the update: ${waiting} come back, ${candidates.length - waiting} stay off`,
    { operation: "old_plugins_decide" },
  );
  return record;
}
