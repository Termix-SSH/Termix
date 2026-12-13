// Turning plugins on and off, with their dependencies and grants.

import fs from "node:fs";
import path from "node:path";
import semver from "semver";
import { pluginLogger } from "../../utils/logger.js";
import { mayRunInSafeMode } from "../safe-mode.js";
import {
  activatePlugin,
  deactivatePlugin,
  getPluginRuntime,
  registerLoadedPlugins,
  unloadPlugin,
} from "../index.js";
import type { LoadedPlugin } from "../loader.js";
import { getPluginsDir } from "../paths.js";
import {
  downloadRelease,
  getDownloadsDir,
  PROVENANCE_SUFFIX,
  type PluginChannel,
  type RegistrySource,
  type RegistryVersion,
} from "../registry-index.js";
import { invalidatePluginPermissionCache } from "../permissions.js";
import { moveWithRetry } from "../fs-retry.js";
import { sameCapabilities } from "../artifact-manifest.js";
import {
  PluginManageError,
  assertNotBuiltIn,
  forgetFrameRegistrations,
  isBundledOnDisk,
  repos,
  serialized,
} from "./common.js";

export async function removeArtifactFiles(
  pluginId: string,
  extra?: string,
): Promise<void> {
  const candidates = new Set<string>([
    path.join(getPluginsDir(), `${pluginId}.tmxplug`),
  ]);
  if (extra) candidates.add(extra);
  for (const file of candidates) {
    await fs.promises.rm(file, { force: true });
    await fs.promises.rm(`${file}.sig`, { force: true });
    await fs.promises.rm(`${file}${PROVENANCE_SUFFIX}`, { force: true });
  }
}

/**
 * With the admin wait on, dangerous capabilities are not granted at install
 * or update: they wait as one held change. Returns the ones held back.
 */
export async function holdDangerousGrants(
  plugin: LoadedPlugin,
  missing: string[],
  userId: string,
): Promise<string[]> {
  const { createHold, getHoldSettings, listHolds, needsHold } =
    await import("../../auth/admin-holds.js");
  const held = needsHold(missing);
  if (held.length === 0) return [];
  const settings = await getHoldSettings();
  if (!settings.active) return [];
  const pending = (await listHolds()).some(
    (hold) =>
      hold.status === "pending" &&
      hold.kind === "plugin_grant" &&
      hold.summary.includes(`(${plugin.id})`),
  );
  if (!pending) {
    await createHold({
      kind: "plugin_grant",
      payload: { pluginId: plugin.id, capabilities: held },
      summary: `give the plugin ${plugin.manifest.name ?? plugin.id} (${plugin.id}) ${held.join(", ")}`,
      requesterId: userId,
      minutes: settings.minutes,
    });
  }
  return held;
}

/** Grants every capability the manifest declares, after the admin agreed. */
export async function grantDeclared(
  plugin: LoadedPlugin,
  userId: string | null,
): Promise<void> {
  if (plugin.source === "bundled") return;
  const { createCurrentPluginPermissionGrantRepository } = await repos();
  const repository = createCurrentPluginPermissionGrantRepository();
  const granted = new Set(
    (await repository.listByPlugin(plugin.id)).map((g) => g.capability),
  );
  const missing = plugin.manifest.capabilities.filter((c) => !granted.has(c));
  const waiting = userId
    ? await holdDangerousGrants(plugin, missing, userId)
    : [];
  for (const capability of missing) {
    if (waiting.includes(capability)) continue;
    await repository.grant({
      pluginId: plugin.id,
      capability,
      grantedBy: userId,
      source: "admin",
    });
  }
  invalidatePluginPermissionCache(plugin.id);
}

export type SwapSource =
  | {
      release: RegistryVersion;
      source: RegistrySource;
      /** Runs on the downloaded file before anything stops; throw to refuse. */
      check?: (file: string) => Promise<void>;
    }
  | { upload: string };

/**
 * Puts a registry release, or an uploaded file, in place of whatever copy of
 * the plugin is loaded. On a failed load the previous copy comes back.
 */
export async function swapIn(
  pluginId: string,
  source: SwapSource,
): Promise<LoadedPlugin> {
  assertNotBuiltIn(pluginId);
  const { loader } = getPluginRuntime();
  const previous = loader.get(pluginId);
  const bundledVersion = loader.bundledVersion(pluginId);
  const useBundled =
    "release" in source &&
    source.source.tier === "official" &&
    bundledVersion !== undefined &&
    bundledVersion === source.release.version &&
    isBundledOnDisk(pluginId);

  // Fetched before anything stops, so a bad download changes nothing.
  const staged = useBundled
    ? null
    : "release" in source
      ? await downloadRelease(pluginId, source.release, source.source)
      : {
          file: source.upload,
          signatureFile: `${source.upload}.sig`,
          provenanceFile: `${source.upload}${PROVENANCE_SUFFIX}`,
        };

  if (staged && "check" in source && source.check) {
    try {
      await source.check(staged.file);
    } catch (error) {
      await fs.promises.rm(staged.file, { force: true });
      await fs.promises.rm(staged.signatureFile, { force: true });
      await fs.promises.rm(staged.provenanceFile, { force: true });
      throw error;
    }
  }

  const finalFile = path.join(getPluginsDir(), `${pluginId}.tmxplug`);
  const backupDir = path.join(getDownloadsDir(), `${pluginId}.previous`);
  const previousArtifact = previous?.artifact;

  await unloadPlugin(pluginId);

  if (previousArtifact && fs.existsSync(previousArtifact)) {
    await fs.promises.mkdir(backupDir, { recursive: true });
    await fs.promises.copyFile(
      previousArtifact,
      path.join(backupDir, "plugin.tmxplug"),
    );
    if (fs.existsSync(`${previousArtifact}.sig`)) {
      await fs.promises.copyFile(
        `${previousArtifact}.sig`,
        path.join(backupDir, "plugin.tmxplug.sig"),
      );
    }
    if (fs.existsSync(`${previousArtifact}${PROVENANCE_SUFFIX}`)) {
      await fs.promises.copyFile(
        `${previousArtifact}${PROVENANCE_SUFFIX}`,
        path.join(backupDir, `plugin.tmxplug${PROVENANCE_SUFFIX}`),
      );
    }
  }

  try {
    await removeArtifactFiles(pluginId, previousArtifact);
    let plugin: LoadedPlugin;
    if (staged) {
      await fs.promises.mkdir(getPluginsDir(), { recursive: true });
      await moveWithRetry(staged.file, finalFile);
      if (fs.existsSync(staged.signatureFile)) {
        await moveWithRetry(staged.signatureFile, `${finalFile}.sig`);
      }
      if (fs.existsSync(staged.provenanceFile)) {
        await moveWithRetry(
          staged.provenanceFile,
          `${finalFile}${PROVENANCE_SUFFIX}`,
        );
      }
      plugin = await loader.loadArtifact(finalFile, loader.bundledIds());
    } else {
      plugin = await loader.loadBundled(pluginId);
    }
    await registerLoadedPlugins([plugin]);
    await forgetFrameRegistrations([pluginId]);
    return plugin;
  } catch (error) {
    await removeArtifactFiles(pluginId);
    await restorePrevious(pluginId, previousArtifact, backupDir);
    throw error;
  } finally {
    await fs.promises.rm(backupDir, { recursive: true, force: true });
    if (staged) {
      await fs.promises.rm(staged.file, { force: true });
      await fs.promises.rm(staged.signatureFile, { force: true });
      await fs.promises.rm(staged.provenanceFile, { force: true });
    }
  }
}

export async function restorePrevious(
  pluginId: string,
  previousArtifact: string | undefined,
  backupDir: string,
): Promise<void> {
  const { loader } = getPluginRuntime();
  if (loader.get(pluginId)) return;
  try {
    const backup = path.join(backupDir, "plugin.tmxplug");
    if (previousArtifact && fs.existsSync(backup)) {
      await fs.promises.copyFile(backup, previousArtifact);
      if (fs.existsSync(`${backup}.sig`)) {
        await fs.promises.copyFile(`${backup}.sig`, `${previousArtifact}.sig`);
      }
      if (fs.existsSync(`${backup}${PROVENANCE_SUFFIX}`)) {
        await fs.promises.copyFile(
          `${backup}${PROVENANCE_SUFFIX}`,
          `${previousArtifact}${PROVENANCE_SUFFIX}`,
        );
      }
      await loader.loadArtifact(previousArtifact, loader.bundledIds());
    } else if (
      loader.bundledVersion(pluginId) !== undefined &&
      isBundledOnDisk(pluginId)
    ) {
      await loader.loadBundled(pluginId);
    }
  } catch (error) {
    pluginLogger.error(
      `Could not restore the previous copy of ${pluginId}`,
      error instanceof Error ? error : new Error(String(error)),
      { operation: "plugin_install" },
    );
  }
}

export async function recordState(
  pluginId: string,
  state: string,
  lastError: string | null,
): Promise<void> {
  const { createCurrentPluginRepository } = await repos();
  await createCurrentPluginRepository().update(pluginId, { state, lastError });
}

/** Starts a plugin and records how it went. Never throws on a failed start. */
export async function startAndRecord(pluginId: string): Promise<string> {
  try {
    await recordState(pluginId, "enabled", null);
    await activatePlugin(pluginId);
    const plugin = getPluginRuntime().loader.get(pluginId);
    if (plugin?.state === "blocked") {
      await recordState(pluginId, "blocked", plugin.lastError);
      return "blocked";
    }
    await retryBlockedDependents(pluginId);
    return "active";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await recordState(pluginId, "failed", message);
    return "failed";
  }
}

/**
 * Starts plugins that stayed blocked because this one was not running, like
 * a layout whose dependency a linked desktop only copies from its server
 * after boot. Without this they wait for the next restart.
 */
export async function retryBlockedDependents(
  pluginId: string,
  seen: Set<string> = new Set([pluginId]),
): Promise<void> {
  const { loader } = getPluginRuntime();
  const waiting = loader
    .list()
    .filter(
      (plugin) =>
        plugin.state === "blocked" &&
        !seen.has(plugin.id) &&
        pluginId in (plugin.manifest.dependencies ?? {}),
    );
  if (waiting.length === 0) return;
  const { createCurrentPluginRepository } = await repos();
  const wanted = new Set(
    (await createCurrentPluginRepository().listAll())
      .filter((record) => ["enabled", "blocked"].includes(record.state))
      .map((record) => record.id),
  );
  for (const plugin of waiting) {
    if (!wanted.has(plugin.id)) continue;
    const ready = Object.keys(plugin.manifest.dependencies ?? {}).every(
      (id) => loader.get(id)?.state === "active",
    );
    if (!ready) continue;
    seen.add(plugin.id);
    await startAndRecord(plugin.id);
  }
}

export async function enabledIds(): Promise<Set<string>> {
  const { createCurrentPluginRepository } = await repos();
  return new Set(
    (await createCurrentPluginRepository().listAll())
      .filter((record) => record.state === "enabled")
      .map((record) => record.id),
  );
}

/** Hard dependencies to start first, deepest first. */
export function dependencyChain(pluginId: string): {
  order: string[];
  missing: string[];
} {
  const { loader } = getPluginRuntime();
  const order: string[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const plugin = loader.get(id);
    if (!plugin) {
      missing.push(id);
      return;
    }
    for (const [dependency, range] of Object.entries(
      plugin.manifest.dependencies ?? {},
    )) {
      const found = loader.get(dependency);
      if (
        found &&
        !semver.satisfies(found.manifest.version, range, {
          includePrerelease: true,
        })
      ) {
        missing.push(`${dependency}@${range}`);
        continue;
      }
      visit(dependency);
    }
    if (id !== pluginId) order.push(id);
  };
  visit(pluginId);
  return { order, missing };
}

/** Running plugins that hard-depend on this one, outermost first. */
export function dependentChain(
  pluginId: string,
  enabled: Set<string>,
): string[] {
  const { loader } = getPluginRuntime();
  const result: string[] = [];
  const visit = (id: string) => {
    for (const plugin of loader.list()) {
      if (!enabled.has(plugin.id) || result.includes(plugin.id)) continue;
      if (!(id in (plugin.manifest.dependencies ?? {}))) continue;
      visit(plugin.id);
      result.push(plugin.id);
    }
  };
  visit(pluginId);
  return result;
}

/** Marks a plugin that was turned off only because a dependency was. */
export const STOPPED_WITH = "stopped with ";

export async function stoppedWith(pluginId: string): Promise<string[]> {
  const { createCurrentPluginRepository } = await repos();
  const marker = STOPPED_WITH + pluginId;
  return (await createCurrentPluginRepository().listAll())
    .filter(
      (record) => record.state === "disabled" && record.lastError === marker,
    )
    .map((record) => record.id);
}

export interface StateChangePlan {
  enable: string[];
  disable: string[];
  missing: string[];
}

export async function planStateChange(
  pluginId: string,
  enabled: boolean,
): Promise<StateChangePlan> {
  const current = await enabledIds();
  if (enabled) {
    const { order, missing } = dependencyChain(pluginId);
    return {
      enable: order.filter((id) => !current.has(id)),
      disable: [],
      missing,
    };
  }
  return {
    enable: [],
    disable: dependentChain(pluginId, current),
    missing: [],
  };
}

/** A local admin consents to the exact mirrored version before granting it access. */
export function enablePluginWithConsent(
  pluginId: string,
  options: { version?: string; capabilities?: string[]; userId: string },
): Promise<StateChangePlan & { state: string }> {
  return serialized(async () => {
    const plugin = getPluginRuntime().loader.get(pluginId);
    if (!plugin)
      throw new PluginManageError("Plugin not found", 404, "NOT_FOUND");
    if (options.version !== plugin.manifest.version) {
      throw new PluginManageError(
        "The plugin version changed; review it again",
        409,
        "CONSENT_MISMATCH",
      );
    }
    assertConsent(options.capabilities, plugin.manifest.capabilities);
    await grantDeclared(plugin, options.userId);
    return setPluginStateUnlocked(pluginId, true);
  });
}

export function setPluginState(
  pluginId: string,
  enabled: boolean,
): Promise<StateChangePlan & { state: string }> {
  return serialized(() => setPluginStateUnlocked(pluginId, enabled));
}

/** setPluginState for a caller already inside serialized(). */
export async function setPluginStateUnlocked(
  pluginId: string,
  enabled: boolean,
): Promise<StateChangePlan & { state: string }> {
  const { loader } = getPluginRuntime();
  if (!loader.get(pluginId)) {
    throw new PluginManageError("Plugin not found", 404, "NOT_FOUND");
  }
  assertNotBuiltIn(pluginId);
  if (enabled && !mayRunInSafeMode(pluginId, loader.list())) {
    throw new PluginManageError(
      "Safe mode is on, so only layout and theme plugins can start",
      409,
      "SAFE_MODE",
    );
  }
  const plan = await planStateChange(pluginId, enabled);

  if (enabled) {
    if (plan.missing.length > 0) {
      throw new PluginManageError(
        "Some dependencies are not installed",
        409,
        "MISSING_DEPENDENCIES",
        { missing: plan.missing },
      );
    }
    for (const id of plan.enable) {
      if ((await startAndRecord(id)) === "failed") {
        await recordState(
          pluginId,
          "blocked",
          `requires plugin "${id}", which could not start`,
        );
        return { ...plan, state: "blocked" };
      }
    }
    const state = await startAndRecord(pluginId);
    if (state === "active") {
      // Bring back what turning this plugin off also turned off.
      for (const id of await stoppedWith(pluginId)) {
        const restore = await planStateChange(id, true);
        if (restore.missing.length > 0) continue;
        for (const dependency of restore.enable)
          await startAndRecord(dependency);
        await startAndRecord(id);
      }
    }
    return { ...plan, state };
  }

  for (const id of plan.disable) {
    await recordState(id, "disabled", STOPPED_WITH + pluginId);
    await deactivatePlugin(id);
  }
  await recordState(pluginId, "disabled", null);
  await deactivatePlugin(pluginId);
  await forgetFrameRegistrations([...plan.disable, pluginId]);
  return { ...plan, state: "stopped" };
}

export interface InstallOptions {
  version?: string;
  /** Install only: the channel to follow from the start. */
  channel?: PluginChannel;
  /** Install only: the registry to install from. Official when unset. */
  registryId?: string;
  userId: string | null;
  acceptCapabilities?: boolean;
  /**
   * The capabilities the consent prompt showed: every one for an install,
   * the added ones for an update. Must match what the release asks for.
   */
  capabilities?: string[];
}

export function assertConsent(
  consented: string[] | undefined,
  asked: readonly string[],
): void {
  if (consented === undefined) {
    throw new PluginManageError(
      "The capabilities agreed to were not sent",
      400,
      "CONSENT_REQUIRED",
    );
  }
  if (!sameCapabilities(consented, asked)) {
    throw new PluginManageError(
      "The capabilities agreed to do not match what this release asks for",
      409,
      "CONSENT_MISMATCH",
      { capabilities: [...asked] },
    );
  }
}
