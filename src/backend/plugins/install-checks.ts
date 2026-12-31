import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { isBuiltInFeatureId } from "../features/list.js";
import semver from "semver";
import { tablePrefix } from "@termix-ssh/plugin-sdk/db";
import fs from "node:fs";
import path from "node:path";
import * as tar from "tar";
import { getUnpackedPluginsDir } from "./paths.js";
import { pluginLogger } from "../logging/logger.js";

/**
 * Termix has one shell and its own themes now, so a plugin that brings a
 * layout or a theme never loads. Its files and data stay.
 */
export function isRetiredLook(manifest: PluginManifest): boolean {
  return (
    manifest.capabilities.includes("ui:layout") ||
    manifest.capabilities.includes("ui:theme") ||
    (manifest.contributes?.layouts?.length ?? 0) > 0 ||
    (manifest.contributes?.themes?.length ?? 0) > 0
  );
}

/** isRetiredLook for a manifest saved in the database. Never a built-in feature. */
export function isRetiredLookRecord(id: string, manifest: unknown): boolean {
  if (isBuiltInFeatureId(id) || !manifest || typeof manifest !== "object") {
    return false;
  }
  const raw = manifest as {
    capabilities?: unknown;
    contributes?: { layouts?: unknown; themes?: unknown };
  };
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  return isRetiredLook({
    capabilities: list(raw.capabilities),
    contributes: {
      layouts: list(raw.contributes?.layouts),
      themes: list(raw.contributes?.themes),
    },
  } as unknown as PluginManifest);
}

export const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/** A layout or theme plugin from before Termix had one built-in look. */
export class RetiredLookError extends Error {
  constructor(readonly pluginId: string) {
    super(
      `"${pluginId}" is a layout or theme plugin. Termix has one built-in look now, so it is ignored`,
    );
    this.name = "RetiredLookError";
  }
}

/** A plugin package that uses the id of a feature built into core. */
export class BuiltInFeatureIdError extends Error {
  constructor(readonly pluginId: string) {
    super(
      `"${pluginId}" is built into Termix, so a plugin with this id is ignored`,
    );
    this.name = "BuiltInFeatureIdError";
  }
}

/** An installed update that the bundled copy has caught up with. */
export class SupersededUpdateError extends Error {
  constructor(id: string, version: string, bundledVersion: string) {
    super(
      `update for "${id}" is ${version}, which is not newer than the bundled ${bundledVersion}`,
    );
    this.name = "SupersededUpdateError";
  }
}

/**
 * Throws unless an artifact may replace the bundled plugin with the same id:
 * a trusted key signed it and its version is strictly higher, so an old
 * signed build can never be replayed as a downgrade.
 */
export function assertBundledUpdate(
  id: string,
  version: unknown,
  signedBy: string | undefined,
  bundledVersion: string | undefined,
  pinnedVersion?: string,
): void {
  if (!signedBy) {
    throw new Error(
      `a bundled plugin already uses the id "${id}"; only an official signed update can replace it`,
    );
  }
  if (typeof version !== "string" || !semver.valid(version)) {
    throw new Error(`update for "${id}" has no valid version`);
  }
  // An admin pinning an exact older release is the one allowed downgrade.
  if (pinnedVersion && pinnedVersion === version) return;
  if (bundledVersion && !semver.gt(version, bundledVersion)) {
    throw new SupersededUpdateError(id, version, bundledVersion);
  }
}

/**
 * True when one id's table prefix starts with the other's: "foo" owns
 * p_foo_*, which already covers every table "foo-bar" (p_foo_bar_*) creates.
 */
export function prefixesOverlap(a: string, b: string): boolean {
  if (a === b) return false;
  const left = tablePrefix(a);
  const right = tablePrefix(b);
  return left.startsWith(right) || right.startsWith(left);
}

/** Whether `target` really lives under `root`, following symlinks. */
export function isRealPathInside(root: string, target: string): boolean {
  try {
    const realRoot = fs.realpathSync(root);
    const relative = path.relative(realRoot, fs.realpathSync(target));
    return (
      relative === "" ||
      (!relative.startsWith("..") && !path.isAbsolute(relative))
    );
  } catch {
    return false;
  }
}

/**
 * The first entry that would land outside the folder it is unpacked into,
 * or null. tar skips these on its own; they are refused before anything is
 * unpacked so the whole archive fails.
 */
export async function unsafeArchivePath(file: string): Promise<string | null> {
  let unsafe: string | null = null;
  await tar.list({
    file,
    onEntry: (entry) => {
      const name = entry.path.replace(/\\/g, "/");
      if (
        !unsafe &&
        (name.startsWith("/") ||
          /^[a-zA-Z]:/.test(name) ||
          name.split("/").includes(".."))
      ) {
        unsafe = entry.path;
      }
    },
  });
  return unsafe;
}

/** Clears unpack folders an install left behind when the process died. */
export async function removeStaleStaging(): Promise<void> {
  const root = getUnpackedPluginsDir();
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(".staging-")) continue;
    await fs.promises
      .rm(path.join(root, entry.name), { recursive: true, force: true })
      .catch(() => {});
  }
}

/** A plugin copy of a built-in feature: its files and data stay as they are. */
export function ignoreBuiltInCopy(pluginId: string, root: string): void {
  pluginLogger.info(
    `Ignoring the plugin copy of ${pluginId} in ${root}: it is built into Termix now`,
    { operation: "plugin_load" },
  );
}
