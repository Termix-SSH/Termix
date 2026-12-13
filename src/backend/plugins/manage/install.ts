// Installing, updating, switching and uninstalling registry plugins.

import fs from "node:fs";
import path from "node:path";
import semver from "semver";
import { pluginLogger } from "../../utils/logger.js";
import { deactivatePlugin, getPluginRuntime } from "../index.js";
import type { LoadedPlugin } from "../loader.js";
import { getPluginDataDir, getUnpackedPluginsDir } from "../paths.js";
import {
  OFFICIAL_REGISTRY_ID,
  canRunRelease,
  fetchRegistryIndex,
  channelReleases,
  findRelease,
  getDownloadsDir,
  latestOnChannel,
  neededTermix,
  officialSource,
  type PluginChannel,
  type RegistryIndex,
  type RegistrySource,
  type RegistryVersion,
} from "../registry-index.js";
import { findSource } from "../registries.js";
import { listArtifactMigrations } from "../artifact-manifest.js";
import { adoptedInto, verifiedAdoption } from "../lifecycle.js";
import { revocationReason } from "../revocation-state.js";
import { checksum as migrationChecksum } from "../migrations.js";
import { resolveDatabaseDialect } from "../../database/db/dialect.js";
import {
  ID_PATTERN,
  PluginManageError,
  addedCapabilities,
  assertNotBuiltIn,
  channelOf,
  forgetFrameRegistrations,
  readPins,
  readUninstalled,
  removeShippedCopy,
  removeUserFolder,
  repos,
  serialized,
  writeUninstalled,
} from "./common.js";
import {
  KEY_CHANGED_MESSAGE,
  keyChanged,
  listRegistry,
  reservedIds,
} from "./registry-list.js";
import {
  type InstallOptions,
  assertConsent,
  dependencyChain,
  dependentChain,
  enabledIds,
  grantDeclared,
  planStateChange,
  recordState,
  removeArtifactFiles,
  startAndRecord,
  swapIn,
} from "./state.js";
import { checkUploadSignature, validateUpload } from "./upload.js";

export function unreachable(error: unknown): PluginManageError {
  return new PluginManageError(
    `Could not reach the plugin registry: ${
      error instanceof Error ? error.message : String(error)
    }`,
    502,
    "REGISTRY_UNREACHABLE",
  );
}

export async function requireRelease(
  pluginId: string,
  version: string | undefined,
  channel: PluginChannel,
  registryId: string = OFFICIAL_REGISTRY_ID,
): Promise<{
  source: RegistrySource;
  release: RegistryVersion;
  latest: RegistryVersion | null;
}> {
  assertNotBuiltIn(pluginId);
  const source = await findSource(registryId);
  if (!source) {
    throw new PluginManageError(
      `The registry "${registryId}" is turned off or was removed`,
      409,
      "REGISTRY_OFF",
    );
  }
  let index: RegistryIndex;
  try {
    index = await fetchRegistryIndex(source);
  } catch (error) {
    throw unreachable(error);
  }
  if (await keyChanged(source, index)) {
    throw new PluginManageError(
      `${source.name}: ${KEY_CHANGED_MESSAGE}`,
      409,
      "KEY_CHANGED",
    );
  }
  if (source.tier !== "official") {
    let official: RegistryIndex;
    try {
      official = await fetchRegistryIndex(officialSource());
    } catch (error) {
      throw unreachable(error);
    }
    const listed = index.plugins.find((entry) => entry.id === pluginId);
    const officialEntry = official.plugins.find(
      (entry) => entry.id === pluginId,
    );
    if (
      reservedIds(official).has(pluginId) &&
      !adoptedInto(officialEntry, source.id, listed)
    ) {
      throw new PluginManageError(
        `${pluginId} is an official plugin and can only come from the official registry`,
        409,
        "RESERVED_ID",
      );
    }
  }
  const found = findRelease(index, pluginId, version, channel);
  if (!found) {
    const listed = index.plugins.find((entry) => entry.id === pluginId);
    if (!version && listed && channelReleases(listed, channel).length > 0) {
      throw new PluginManageError(
        `No ${channel} version of ${pluginId} runs on this version of Termix`,
        409,
        "INCOMPATIBLE",
      );
    }
    throw new PluginManageError(
      version
        ? `${pluginId} ${version} is not in ${source.name}`
        : `${pluginId} is not in ${source.name}`,
      404,
      "NOT_IN_REGISTRY",
    );
  }
  if (!canRunRelease(found.release)) {
    const termix = neededTermix(found.release);
    throw new PluginManageError(
      termix
        ? `${pluginId} ${found.release.version} needs Termix ${termix}`
        : `${pluginId} ${found.release.version} does not run on this version of Termix`,
      409,
      "INCOMPATIBLE",
    );
  }
  return {
    source,
    release: found.release,
    latest: latestOnChannel(found.plugin, channel),
  };
}

/** Called inside the mirror's install lock for an unpacked server bundle. */
export async function loadOfficialMirror(
  pluginId: string,
  version: string,
): Promise<LoadedPlugin> {
  assertNotBuiltIn(pluginId);
  if (!semver.valid(version)) throw new Error("Invalid bundled version");
  const { source, release } = await requireRelease(pluginId, version, "stable");
  return swapIn(pluginId, { source, release });
}

/** What a registry install is recorded as. */
export function tierFor(plugin: LoadedPlugin, source: RegistrySource): string {
  if (source.tier === "official" && plugin.source === "bundled") {
    return "bundled";
  }
  return source.tier;
}

/** The version to hold at: an explicit pick that is not the newest. */
export function pinFor(
  release: RegistryVersion,
  latest: RegistryVersion | null,
  requested: string | undefined,
): string | null {
  if (!requested) return null;
  return latest && latest.version === release.version ? null : release.version;
}

export async function applyPin(
  pluginId: string,
  pin: string | null,
): Promise<void> {
  const { loader } = getPluginRuntime();
  const pins = await readPins();
  if (pin) pins.set(pluginId, pin);
  else pins.delete(pluginId);
  loader.setPinned(pins);
}

export function installPlugin(
  pluginId: string,
  options: InstallOptions,
): Promise<{ id: string; version: string; state: string }> {
  return serialized(async () => {
    assertNotBuiltIn(pluginId);
    const { createCurrentPluginRepository } = await repos();
    const repository = createCurrentPluginRepository();
    // A record with no code is a plugin an older image shipped: install fills it in.
    if (
      (await repository.findById(pluginId)) &&
      getPluginRuntime().loader.get(pluginId)
    ) {
      throw new PluginManageError(
        "Plugin is already installed",
        409,
        "ALREADY_INSTALLED",
      );
    }

    const channel = options.channel ?? "stable";
    const { source, release, latest } = await requireRelease(
      pluginId,
      options.version,
      channel,
      options.registryId,
    );
    assertConsent(options.capabilities, release.capabilities);
    const pin = pinFor(release, latest, options.version);
    await applyPin(pluginId, pin);

    let plugin: LoadedPlugin;
    try {
      plugin = await swapIn(pluginId, { release, source });
    } catch (error) {
      await applyPin(pluginId, null);
      throw new PluginManageError(
        error instanceof Error ? error.message : String(error),
        500,
        "INSTALL_FAILED",
      );
    }

    await repository.update(pluginId, {
      registryId: source.id,
      tier: tierFor(plugin, source),
      pinnedVersion: pin,
      channel,
    });
    await grantDeclared(plugin, options.userId);

    const { missing } = dependencyChain(pluginId);
    if (missing.length > 0) {
      await recordState(
        pluginId,
        "blocked",
        `requires ${missing.map((id) => `"${id}"`).join(", ")}, which is not installed`,
      );
      return { id: pluginId, version: release.version, state: "blocked" };
    }
    for (const id of (await planStateChange(pluginId, true)).enable) {
      await startAndRecord(id);
    }
    const state = await startAndRecord(pluginId);
    pluginLogger.info(`Installed plugin ${pluginId}@${release.version}`, {
      operation: "plugin_install",
    });
    return { id: pluginId, version: release.version, state };
  });
}

export interface BringBackOptions {
  /** The version it ran before. Tried first, then the newest that runs here. */
  version?: string;
  /** A signed .tmxplug from the old plugins file, instead of the registry. */
  file?: { buffer: Buffer; signature: string };
}

/**
 * Brings back a plugin an older Termix shipped and ran, without asking
 * anyone. The old install already stored its capability grants.
 */
export function bringBackPlugin(
  pluginId: string,
  options: BringBackOptions = {},
): Promise<{ version: string; state: string }> {
  return serialized(async () => {
    assertNotBuiltIn(pluginId);
    const { createCurrentPluginRepository } = await repos();
    const repository = createCurrentPluginRepository();
    let plugin = getPluginRuntime().loader.get(pluginId);
    if (!plugin && options.file) {
      const { buffer, signature } = options.file;
      if (!checkUploadSignature(buffer, signature).official) {
        throw new PluginManageError(
          "Only an official signature can bring back a plugin",
          400,
          "NOT_OFFICIAL",
        );
      }
      const manifest = validateUpload(buffer);
      if (manifest.id !== pluginId) {
        throw new PluginManageError(
          `The file holds ${manifest.id}, not ${pluginId}`,
          400,
          "WRONG_PLUGIN",
        );
      }
      const file = path.join(getDownloadsDir(), `restore-${pluginId}.tmxplug`);
      await fs.promises.mkdir(getDownloadsDir(), { recursive: true });
      await fs.promises.writeFile(file, buffer);
      await fs.promises.writeFile(`${file}.sig`, signature);
      plugin = await swapIn(pluginId, { upload: file });
      await repository.update(pluginId, {
        tier: "official",
        registryId: OFFICIAL_REGISTRY_ID,
        pinnedVersion: null,
      });
    } else if (!plugin) {
      const found = await requireRelease(
        pluginId,
        options.version,
        "stable",
      ).catch((error: unknown) => {
        const fallBack =
          options.version &&
          error instanceof PluginManageError &&
          ["NOT_IN_REGISTRY", "INCOMPATIBLE"].includes(error.code);
        if (fallBack) return requireRelease(pluginId, undefined, "stable");
        throw error;
      });
      plugin = await swapIn(pluginId, found);
      await repository.update(pluginId, {
        registryId: found.source.id,
        tier: tierFor(plugin, found.source),
        pinnedVersion: null,
      });
    }
    const version = plugin.manifest.version;
    const { missing } = dependencyChain(pluginId);
    if (missing.length > 0) {
      await recordState(
        pluginId,
        "blocked",
        `requires ${missing.map((id) => `"${id}"`).join(", ")}, which is not installed`,
      );
      return { version, state: "blocked" };
    }
    for (const id of (await planStateChange(pluginId, true)).enable) {
      await startAndRecord(id);
    }
    const state = await startAndRecord(pluginId);
    pluginLogger.info(`Brought back plugin ${pluginId}@${version}`, {
      operation: "plugin_install",
    });
    return { version, state };
  });
}

export function updatePlugin(
  pluginId: string,
  options: InstallOptions,
): Promise<{ id: string; version: string; state: string }> {
  return serialized(() => updateUnlocked(pluginId, options));
}

/**
 * Moves an old official plugin to the community developer who took it over,
 * or back to the official copy. Nothing switches by itself: an admin asks
 * for it. Data, settings and grants stay; added capabilities need consent
 * like an update. See lifecycle.ts for the signed hand off.
 */
export function switchPluginRegistry(
  pluginId: string,
  options: InstallOptions & { registryId: string },
): Promise<{ id: string; version: string; state: string }> {
  return serialized(() => updateUnlocked(pluginId, options, true));
}

export async function updateUnlocked(
  pluginId: string,
  options: InstallOptions,
  switching = false,
): Promise<{ id: string; version: string; state: string }> {
  assertNotBuiltIn(pluginId);
  const { createCurrentPluginRepository } = await repos();
  const repository = createCurrentPluginRepository();
  const record = await repository.findById(pluginId);
  const { loader } = getPluginRuntime();
  const live = loader.get(pluginId);
  if (!record || !live) {
    throw new PluginManageError("Plugin not found", 404, "NOT_FOUND");
  }

  const from = record.registryId ?? OFFICIAL_REGISTRY_ID;
  const to = switching ? options.registryId! : from;
  if (switching) await assertSwitch(pluginId, from, to);
  const { source, release, latest } = await requireRelease(
    pluginId,
    switching ? undefined : options.version,
    channelOf(record),
    to,
  );
  if (switching) assertNotRevoked(pluginId, release, source);
  if (!switching && release.version === live.manifest.version) {
    throw new PluginManageError(
      `${pluginId} ${release.version} is already installed`,
      409,
      "SAME_VERSION",
    );
  }
  // Going back takes the admin naming the older version.
  if (
    !switching &&
    !options.version &&
    semver.valid(release.version) &&
    semver.valid(live.manifest.version) &&
    semver.lt(release.version, live.manifest.version)
  ) {
    throw new PluginManageError(
      `${pluginId} ${release.version} is older than the installed ${live.manifest.version}`,
      409,
      "NOT_NEWER",
    );
  }

  const added = addedCapabilities(
    live.manifest.capabilities,
    release.capabilities,
  );
  if (added.length > 0) {
    if (!options.acceptCapabilities) {
      throw new PluginManageError(
        "This version asks for new capabilities",
        409,
        "CAPABILITIES_ADDED",
        { capabilities: added },
      );
    }
    assertConsent(options.capabilities, added);
  }

  const wasEnabled = record.state !== "disabled";
  const pin = pinFor(release, latest, options.version);
  await applyPin(pluginId, pin);

  let plugin: LoadedPlugin;
  try {
    plugin = await swapIn(pluginId, {
      release,
      source,
      ...(switching
        ? { check: (file) => assertNoNewerData(pluginId, file) }
        : {}),
    });
  } catch (error) {
    await applyPin(pluginId, record.pinnedVersion ?? null);
    if (wasEnabled && loader.get(pluginId)) await startAndRecord(pluginId);
    if (error instanceof PluginManageError) throw error;
    throw new PluginManageError(
      error instanceof Error ? error.message : String(error),
      500,
      "UPDATE_FAILED",
    );
  }

  await repository.update(pluginId, {
    registryId: source.id,
    tier: tierFor(plugin, source),
    pinnedVersion: pin,
  });
  await grantDeclared(plugin, options.userId);

  const state = wasEnabled ? await startAndRecord(pluginId) : "stopped";
  pluginLogger.info(
    switching
      ? `Switched plugin ${pluginId} from the ${from} registry ${live.manifest.version} to the ${source.id} registry ${release.version}`
      : `Updated plugin ${pluginId} from ${live.manifest.version} to ${release.version}`,
    { operation: switching ? "plugin_switch" : "plugin_update" },
  );
  return { id: pluginId, version: release.version, state };
}

/** A switch goes only along a signed hand off, one way or back. */
export async function assertSwitch(
  pluginId: string,
  from: string,
  to: string,
): Promise<void> {
  if (from === to) {
    throw new PluginManageError(
      `${pluginId} already comes from that registry`,
      409,
      "SAME_REGISTRY",
    );
  }
  let official: RegistryIndex;
  try {
    official = await fetchRegistryIndex(officialSource());
  } catch (error) {
    throw unreachable(error);
  }
  const entry = official.plugins.find((plugin) => plugin.id === pluginId);
  const claim = entry ? verifiedAdoption(entry) : null;
  const along =
    claim &&
    ((from === OFFICIAL_REGISTRY_ID && to === claim.registry) ||
      (from === claim.registry && to === OFFICIAL_REGISTRY_ID));
  // Going back to the official copy also works once the hand off is gone.
  const back = entry && to === OFFICIAL_REGISTRY_ID;
  if (!along && !back) {
    throw new PluginManageError(
      `${pluginId} has no signed hand off to that registry`,
      409,
      "NOT_ADOPTED",
    );
  }
}

/** A revoked release would only fail to start, so refuse it up front. */
export function assertNotRevoked(
  pluginId: string,
  release: RegistryVersion,
  source: RegistrySource,
): void {
  const reason = revocationReason({
    id: pluginId,
    version: release.version,
    signedTier: source.tier === "community" ? "community" : "official",
  });
  if (reason) throw new PluginManageError(reason, 409, "REVOKED");
}

/**
 * Switching to another copy must not leave tables it does not know about:
 * every migration this server applied must be in the new file.
 */
export async function assertNoNewerData(
  pluginId: string,
  file: string,
): Promise<void> {
  const { createCurrentPluginMigrationRepository } = await repos();
  const applied =
    await createCurrentPluginMigrationRepository().listByPlugin(pluginId);
  if (applied.length === 0) return;
  const shipped = listArtifactMigrations(
    await fs.promises.readFile(file),
    resolveDatabaseDialect(),
  );
  // A changed copy of an applied migration would stop the plugin at start.
  const extra = applied
    .filter((row) => {
      const sql = shipped.get(row.migrationId);
      return sql === undefined || migrationChecksum(sql) !== row.checksum;
    })
    .map((row) => row.migrationId);
  if (extra.length > 0) {
    throw new PluginManageError(
      `This copy of ${pluginId} does not know the data changes ${extra.join(", ")}, so switching would risk the data`,
      409,
      "NEWER_DATA",
      { migrations: extra },
    );
  }
}

export interface UpdateAllResult {
  updated: Array<{ id: string; version: string }>;
  needsReview: Array<{ id: string; capabilities: string[] }>;
  failed: Array<{ id: string; error: string }>;
}

/**
 * Updates every plugin with a newer compatible release. One that asks for
 * new capabilities is never updated here: it waits for an admin to review.
 */
export function updateAllPlugins(options: {
  userId: string | null;
  onlyAutoUpdate?: boolean;
}): Promise<UpdateAllResult> {
  return serialized(async () => {
    const result: UpdateAllResult = {
      updated: [],
      needsReview: [],
      failed: [],
    };
    const listing = await listRegistry({ force: true });
    for (const entry of listing.plugins) {
      if (!entry.updateAvailable || entry.pinnedVersion) continue;
      if (options.onlyAutoUpdate && !entry.autoUpdate) continue;
      if (entry.addedCapabilities.length > 0) {
        result.needsReview.push({
          id: entry.id,
          capabilities: entry.addedCapabilities,
        });
        continue;
      }
      try {
        const done = await updateUnlocked(entry.id, { userId: options.userId });
        result.updated.push({ id: done.id, version: done.version });
      } catch (error) {
        result.failed.push({
          id: entry.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return result;
  });
}

export function uninstallPlugin(
  pluginId: string,
): Promise<{ id: string; removed: { tables: string[]; kvKeys: number } }> {
  return serialized(() => uninstallPluginUnlocked(pluginId));
}

/** uninstallPlugin for a caller already inside serialized(). */
export async function uninstallPluginUnlocked(
  pluginId: string,
): Promise<{ id: string; removed: { tables: string[]; kvKeys: number } }> {
  if (!ID_PATTERN.test(pluginId)) {
    throw new PluginManageError("Invalid plugin id", 400, "INVALID_ID");
  }
  assertNotBuiltIn(pluginId);
  const { createCurrentPluginRepository } = await repos();
  const repository = createCurrentPluginRepository();
  const record = await repository.findById(pluginId);
  const { loader } = getPluginRuntime();
  const live = loader.get(pluginId);
  if (!record && !live) {
    throw new PluginManageError("Plugin not found", 404, "NOT_FOUND");
  }
  const shipped = loader.bundledIds().has(pluginId);

  const dependents = dependentChain(pluginId, await enabledIds());
  if (dependents.length > 0) {
    throw new PluginManageError(
      "Other plugins depend on this one",
      409,
      "HAS_DEPENDENTS",
      { dependents },
    );
  }

  if (live) await deactivatePlugin(pluginId);

  const { removePluginData } = await import("../data.js");
  const removed = await removePluginData(pluginId, {
    knownPluginIds: loader.list().map((plugin) => plugin.id),
  });

  if (live) loader.forget(pluginId);
  await removeArtifactFiles(pluginId, live?.artifact);
  await removeUserFolder(pluginId, live);
  await fs.promises.rm(path.join(getUnpackedPluginsDir(), pluginId), {
    recursive: true,
    force: true,
  });
  await fs.promises.rm(getPluginDataDir(pluginId), {
    recursive: true,
    force: true,
  });
  await repository.delete(pluginId);
  await applyPin(pluginId, null);
  await forgetFrameRegistrations([pluginId]);

  // Ignored even when the files are gone: a recreated container brings
  // the image's copy back, and it must not load in place of a reinstall.
  if (shipped) {
    const uninstalled = await readUninstalled();
    uninstalled.add(pluginId);
    await writeUninstalled(uninstalled);
    await removeShippedCopy(pluginId);
  }

  pluginLogger.info(`Uninstalled plugin ${pluginId}`, {
    operation: "plugin_uninstall",
  });
  return {
    id: pluginId,
    removed: { tables: removed.tables, kvKeys: removed.kvKeys },
  };
}
