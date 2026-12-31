// Shared state and small helpers for installing and managing plugins.

import { isBuiltInFeatureId } from "../../features/list.js";
import fs from "node:fs";
import path from "node:path";
import { pluginLogger } from "../../logging/logger.js";
import { getPluginRuntime } from "../runtime.js";
import type { PluginLoader } from "../loader.js";
import type { LoadedPlugin } from "../loaded.js";
import { prefixesOverlap } from "../install-checks.js";
import { getBundledPluginsDir, getPluginsDir } from "../paths.js";
import { parsePluginChannel } from "../registry-index.js";
import { loadCustomRegistryKeys } from "../registries.js";
import { getErrorMessage } from "../../utils/error-message.js";

const UNINSTALLED_KEY = "plugins_uninstalled";

export const DEVELOPER_MODE_KEY = "plugins_developer_mode";

/** Installed from a file with no registry signature behind it. Never cleared. */
export const UNVERIFIED_TIER = "unverified";

export class PluginManageError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** Built-in features are part of core: never installed, updated or removed. */
export function assertNotBuiltIn(pluginId: string): void {
  if (isBuiltInFeatureId(pluginId)) {
    throw new PluginManageError(
      `${pluginId} is built into Termix`,
      409,
      "BUILT_IN",
    );
  }
}

/** Every plugin this server knows: loaded ones and ones it only has data of. */
export async function knownPluginIds(): Promise<string[]> {
  const { createCurrentPluginRepository } = await repos();
  return [
    ...new Set([
      ...(await createCurrentPluginRepository().listAll()).map((row) => row.id),
      ...getPluginRuntime()
        .loader.list()
        .map((plugin) => plugin.id),
    ]),
  ];
}

/**
 * A new plugin's tables may not fall under the prefix of another one. The
 * loader checks that for running plugins, this one also for plugins that are
 * off or whose code is missing, since their data is still here.
 */
export async function assertOwnPrefix(pluginId: string): Promise<void> {
  const other = (await knownPluginIds()).find((id) =>
    prefixesOverlap(id, pluginId),
  );
  if (!other) return;
  throw new PluginManageError(
    isBuiltInFeatureId(other)
      ? `The id ${pluginId} is too close to ${other}, which is part of Termix`
      : `The id ${pluginId} is too close to ${other}, which has data on this server. Remove ${other} first`,
    409,
    "ID_OVERLAP",
  );
}

let queue: Promise<unknown> = Promise.resolve();

/** One change at a time: dependencies make concurrent changes unsafe. */
export function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

export async function repos() {
  return import("../../database/repositories/factory.js");
}

/**
 * What a plugin's frame registered is saved per user and replayed at boot. It
 * describes the copy that ran, so it goes when the plugin stops or another
 * copy loads; the frame saves it again the next time it starts.
 */
export async function forgetFrameRegistrations(
  pluginIds: string[],
): Promise<void> {
  try {
    const { createCurrentFrameRegistrationRepository } = await repos();
    const repository = createCurrentFrameRegistrationRepository();
    for (const id of new Set(pluginIds)) await repository.deleteByPluginId(id);
  } catch (error) {
    pluginLogger.warn("Could not clear saved frame registrations", {
      operation: "plugin_frame_registrations_clear",
      error: getErrorMessage(error),
    });
  }
}

export async function readUninstalled(): Promise<Set<string>> {
  const { createCurrentSettingsRepository } = await repos();
  const raw = await createCurrentSettingsRepository().get(UNINSTALLED_KEY);
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw);
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

export async function writeUninstalled(ids: Set<string>): Promise<void> {
  const { createCurrentSettingsRepository } = await repos();
  await createCurrentSettingsRepository().set(
    UNINSTALLED_KEY,
    JSON.stringify([...ids].sort()),
  );
  getPluginRuntime().loader.setUninstalled(ids);
}

async function readPins(): Promise<Map<string, string>> {
  const { createCurrentPluginRepository } = await repos();
  const pins = new Map<string, string>();
  for (const record of await createCurrentPluginRepository().listAll()) {
    if (record.pinnedVersion) pins.set(record.id, record.pinnedVersion);
  }
  return pins;
}

/** Called once before the boot scan, so it honours uninstalls and pins. */
export async function applyStoredPluginChoices(
  loader: PluginLoader,
): Promise<void> {
  await loadCustomRegistryKeys();
  try {
    loader.setUninstalled(await readUninstalled());
    loader.setPinned(await readPins());
  } catch (error) {
    pluginLogger.warn(
      `Could not read stored plugin choices: ${getErrorMessage(error)}`,
      { operation: "plugin_init" },
    );
  }
}

export const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export function isBundledOnDisk(pluginId: string): boolean {
  return fs.existsSync(
    path.join(getBundledPluginsDir(), pluginId, "manifest.json"),
  );
}

/** Whether `target` is a folder strictly inside `root`. */
function isStrictlyInside(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

/** A plugin dropped in as a plain folder under the plugins directory. */
export async function removeUserFolder(
  pluginId: string,
  live: LoadedPlugin | undefined,
): Promise<void> {
  const root = getPluginsDir();
  const candidates = new Set([path.join(root, pluginId)]);
  if (live?.source === "user" && !live.artifact) candidates.add(live.dir);
  for (const dir of candidates) {
    if (!isStrictlyInside(root, dir)) continue;
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

/**
 * Deletes the copy that shipped in the image. A read-only install keeps the
 * files, which is fine: the id is on the ignore list either way.
 */
export async function removeShippedCopy(pluginId: string): Promise<void> {
  const root = getBundledPluginsDir();
  const dir = path.join(root, pluginId);
  if (!isStrictlyInside(root, dir)) return;
  try {
    await fs.promises.rm(dir, { recursive: true, force: true });
  } catch (error) {
    pluginLogger.warn(
      `Could not delete the shipped copy of ${pluginId}, it stays ignored: ${getErrorMessage(
        error,
      )}`,
      { operation: "plugin_uninstall" },
    );
  }
}

export async function isLinkedDesktop(): Promise<boolean> {
  if (process.env.ELECTRON_EMBEDDED !== "true") return false;
  const { getLink } = await import("../../sync/client/link-store.js");
  return Boolean(await getLink());
}

export function channelOf(
  record: { channel?: string | null } | null | undefined,
) {
  return parsePluginChannel(record?.channel) ?? "stable";
}

export function addedCapabilities(
  current: readonly string[],
  next: readonly string[],
): string[] {
  const have = new Set(current);
  return next.filter((capability) => !have.has(capability));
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

export async function getDeveloperMode(): Promise<boolean> {
  const { createCurrentSettingsRepository } = await repos();
  return (
    (await createCurrentSettingsRepository().get(DEVELOPER_MODE_KEY)) === "true"
  );
}
