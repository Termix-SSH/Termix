// Installing a plugin file an admin uploaded, and bundled restores.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pluginLogger } from "../../logging/logger.js";
import {
  deactivatePlugin,
  getPluginRuntime,
  registerLoadedPlugins,
  unloadPlugin,
} from "../index.js";
import { LEGACY_COMMUNITY_ERROR, isLegacyPlugin } from "../isolation.js";
import type { LoadedPlugin } from "../loader.js";
import { getUnpackedPluginsDir } from "../paths.js";
import {
  getDownloadsDir,
  isApiCompatible,
  neededTermix,
} from "../registry-index.js";
import { readArtifactManifest } from "../artifact-manifest.js";
import {
  parseManifest,
  pluginFeatures,
  type PluginManifest,
} from "../manifest.js";
import { requireSignedPlugins, verifyAnyTrusted } from "../trust.js";
import {
  ID_PATTERN,
  PluginManageError,
  UNVERIFIED_TIER,
  assertNotBuiltIn,
  forgetFrameRegistrations,
  isBundledOnDisk,
  repos,
  serialized,
} from "./common.js";
import { applyPin } from "./install.js";
import { getDeveloperMode } from "./options.js";
import {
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
import { getErrorMessage } from "../../utils/error-message.js";

/** 50 MB, the most nginx lets through to /plugins. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const UPLOAD_TTL_MS = 30 * 60_000;

interface StagedUpload {
  file: string;
  manifest: PluginManifest;
  expiresAt: number;
  /** Set when the upload came with a .sig an official key made. */
  official: boolean;
}

const uploads = new Map<string, StagedUpload>();

export async function clearUploads(now = Infinity): Promise<void> {
  for (const [token, upload] of uploads) {
    if (upload.expiresAt > now) continue;
    uploads.delete(token);
    await fs.promises.rm(upload.file, { force: true });
  }
}

interface UploadPreview {
  token: string;
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  features: string[];
  capabilities: string[];
  /** The version of an earlier upload this one replaces. */
  replaces: string | null;
  /** The .sig sent with it was made by the official Termix key. */
  official: boolean;
}

/**
 * Checks a .sig sent with an upload. An official signature makes the file
 * the same as a registry download, so it may stand in for one that could not
 * be fetched (an offline install). Anything else is refused.
 */
export function checkUploadSignature(
  buffer: Buffer,
  signature: string,
): { official: boolean } {
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const result = verifyAnyTrusted(buffer, sha256, signature, {
    mode: "download",
  });
  if (result.ok === false) {
    throw new PluginManageError(
      `The signature does not match this file: ${result.reason}`,
      400,
      "INVALID_SIGNATURE",
    );
  }
  return { official: result.tier === "official" };
}

async function assertUploadsAllowed(): Promise<void> {
  if (!(await getDeveloperMode())) {
    throw new PluginManageError(
      "Installing from a file needs developer mode",
      403,
      "DEVELOPER_MODE_OFF",
    );
  }
  if (requireSignedPlugins()) {
    throw new PluginManageError(
      "TERMIX_REQUIRE_SIGNED_PLUGINS is on, so unsigned files cannot be installed",
      403,
      "SIGNED_ONLY",
    );
  }
}

export function validateUpload(buffer: Buffer): PluginManifest {
  let raw: Record<string, unknown>;
  try {
    raw = readArtifactManifest(buffer);
  } catch (error) {
    throw new PluginManageError(
      getErrorMessage(error),
      400,
      "INVALID_ARTIFACT",
    );
  }
  const { manifest, errors } = parseManifest(raw);
  if (!manifest) {
    throw new PluginManageError(
      `The manifest is not valid: ${errors.join("; ")}`,
      400,
      "INVALID_MANIFEST",
    );
  }
  assertNotBuiltIn(manifest.id);
  if (isLegacyPlugin({ manifest })) {
    throw new PluginManageError(LEGACY_COMMUNITY_ERROR, 409, "INCOMPATIBLE");
  }
  if (!isApiCompatible(String(manifest.engine.api))) {
    throw new PluginManageError(
      `${manifest.id} ${manifest.version} does not run on this version of Termix`,
      409,
      "INCOMPATIBLE",
    );
  }
  const termix = neededTermix({ engine: manifest.engine });
  if (termix) {
    throw new PluginManageError(
      `${manifest.id} ${manifest.version} needs Termix ${termix}`,
      409,
      "INCOMPATIBLE",
    );
  }
  return manifest;
}

/**
 * Only another upload of the same id can be replaced from a file. An
 * officially signed file may also fill in a plugin whose code is missing, like
 * one that was on but could not be downloaded.
 */
async function assertReplaceable(
  pluginId: string,
  official = false,
): Promise<string | null> {
  const { loader } = getPluginRuntime();
  if (official && !loader.get(pluginId)) return null;
  if (loader.bundledIds().has(pluginId)) {
    throw new PluginManageError(
      `${pluginId} ships with Termix and can only be replaced by a signed release`,
      409,
      "BUNDLED_ID",
    );
  }
  const { createCurrentPluginRepository } = await repos();
  const record = await createCurrentPluginRepository().findById(pluginId);
  if (!record) return null;
  if (record.tier !== UNVERIFIED_TIER) {
    throw new PluginManageError(
      "A plugin with this id is already installed from another source",
      409,
      "ALREADY_INSTALLED",
    );
  }
  return record.version;
}

/**
 * Checks an uploaded .tmxplug and holds it until the admin agrees to what
 * it asks for. Nothing is loaded yet.
 */
export async function stageUpload(
  buffer: Buffer,
  signature: string | null = null,
): Promise<UploadPreview> {
  await assertUploadsAllowed();
  await clearUploads(Date.now());
  const manifest = validateUpload(buffer);
  const { official } = signature
    ? checkUploadSignature(buffer, signature)
    : { official: false };
  const replaces = await assertReplaceable(manifest.id, official);

  const token = crypto.randomBytes(16).toString("hex");
  const dir = getDownloadsDir();
  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, `upload-${token}.tmxplug`);
  await fs.promises.writeFile(file, buffer);
  // Next to the file, where the loader looks for it.
  if (signature) await fs.promises.writeFile(`${file}.sig`, signature);
  uploads.set(token, {
    file,
    manifest,
    expiresAt: Date.now() + UPLOAD_TTL_MS,
    official,
  });

  return {
    token,
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description ?? "",
    author: manifest.author?.name ?? "",
    features: pluginFeatures(manifest.features),
    capabilities: [...manifest.capabilities],
    replaces,
    official,
  };
}

/** Installs a staged upload. It stays marked unverified for good. */
export function installUpload(
  token: string,
  options: { userId: string | null; capabilities?: string[] },
): Promise<{ id: string; version: string; state: string }> {
  return serialized(async () => {
    await assertUploadsAllowed();
    const upload = uploads.get(token);
    if (!upload || upload.expiresAt < Date.now()) {
      throw new PluginManageError(
        "The uploaded file has expired, upload it again",
        404,
        "UPLOAD_EXPIRED",
      );
    }
    const pluginId = upload.manifest.id;
    // Read again: the staged file is what gets loaded, not the first look.
    const manifest = validateUpload(await fs.promises.readFile(upload.file));
    if (manifest.id !== pluginId) {
      throw new PluginManageError(
        "The staged file changed",
        409,
        "UPLOAD_CHANGED",
      );
    }
    assertConsent(options.capabilities, manifest.capabilities);
    await assertReplaceable(pluginId, upload.official);

    const { createCurrentPluginRepository } = await repos();
    const repository = createCurrentPluginRepository();
    const before = await repository.findById(pluginId);
    const wasEnabled = !before || before.state !== "disabled";

    uploads.delete(token);
    let plugin: LoadedPlugin;
    try {
      plugin = await swapIn(pluginId, { upload: upload.file });
    } catch (error) {
      await fs.promises.rm(upload.file, { force: true });
      await fs.promises.rm(`${upload.file}.sig`, { force: true });
      const { loader } = getPluginRuntime();
      if (before && wasEnabled && loader.get(pluginId)) {
        await startAndRecord(pluginId);
      }
      throw new PluginManageError(
        getErrorMessage(error),
        500,
        "INSTALL_FAILED",
      );
    }

    await repository.update(pluginId, {
      tier: upload.official ? "official" : UNVERIFIED_TIER,
      registryId: null,
      pinnedVersion: null,
      autoUpdate: false,
    });
    await grantDeclared(plugin, options.userId);

    if (!wasEnabled) {
      return { id: pluginId, version: manifest.version, state: "stopped" };
    }
    const { missing } = dependencyChain(pluginId);
    if (missing.length > 0) {
      await recordState(
        pluginId,
        "blocked",
        `requires ${missing.map((id) => `"${id}"`).join(", ")}, which is not installed`,
      );
      return { id: pluginId, version: manifest.version, state: "blocked" };
    }
    for (const id of (await planStateChange(pluginId, true)).enable) {
      await startAndRecord(id);
    }
    const state = await startAndRecord(pluginId);
    pluginLogger.warn(
      `Installed ${upload.official ? "officially signed" : "unverified"} plugin ${pluginId}@${manifest.version} from a file`,
      { operation: "plugin_install" },
    );
    return { id: pluginId, version: manifest.version, state };
  });
}

/**
 * Loads the copy in the bundled folder again. Running dependents stop first
 * and start again after. `prepare` runs once the plugin is stopped, for work
 * that needs its files out of use.
 */
async function reloadBundledUnlocked(
  pluginId: string,
  prepare?: (previous: LoadedPlugin | undefined) => Promise<void>,
): Promise<{ id: string; version: string; state: string }> {
  assertNotBuiltIn(pluginId);
  const { loader } = getPluginRuntime();
  const previous = loader.get(pluginId);
  if (previous && previous.source !== "bundled" && !prepare) {
    throw new PluginManageError(
      `${pluginId} is not loaded from the bundled folder`,
      409,
      "NOT_BUNDLED",
    );
  }
  const dependents = previous
    ? dependentChain(pluginId, await enabledIds()).filter(
        (id) => loader.get(id)?.state === "active",
      )
    : [];
  for (const id of dependents) await deactivatePlugin(id);
  await unloadPlugin(pluginId);
  if (prepare) await prepare(previous);

  const plugin = await loader.loadBundled(pluginId);
  await registerLoadedPlugins([plugin]);

  let state = "stopped";
  if ((await enabledIds()).has(pluginId)) {
    const { missing } = dependencyChain(pluginId);
    state = missing.length > 0 ? "blocked" : await startAndRecord(pluginId);
  }
  for (const id of [...dependents].reverse()) await startAndRecord(id);
  return { id: pluginId, version: plugin.manifest.version, state };
}

/**
 * Loads the copy in the bundled folder again after it was rebuilt, for the
 * dev runner.
 */
export function reloadBundledPlugin(
  pluginId: string,
): Promise<{ id: string; version: string; state: string }> {
  return serialized(() => reloadBundledUnlocked(pluginId));
}

/**
 * Puts a bundled plugin back to the copy that shipped with this install,
 * dropping any update downloaded over it. The shipped version is pinned so
 * auto update does not bring a broken release straight back; unpin it in the
 * Plugins tab to follow updates again.
 */
export function restoreBundledPlugin(
  pluginId: string,
): Promise<{ id: string; version: string; state: string }> {
  return serialized(async () => {
    if (!ID_PATTERN.test(pluginId)) {
      throw new PluginManageError("Invalid plugin id", 400, "INVALID_ID");
    }
    assertNotBuiltIn(pluginId);
    const { loader } = getPluginRuntime();
    if (!loader.bundledIds().has(pluginId) || !isBundledOnDisk(pluginId)) {
      throw new PluginManageError(
        "This plugin has no bundled copy",
        409,
        "NO_BUNDLED_COPY",
      );
    }
    const { createCurrentPluginRepository } = await repos();
    const repository = createCurrentPluginRepository();
    const result = await reloadBundledUnlocked(pluginId, async (previous) => {
      await removeArtifactFiles(pluginId, previous?.artifact);
      await fs.promises.rm(path.join(getUnpackedPluginsDir(), pluginId), {
        recursive: true,
        force: true,
      });
    });
    await repository.update(pluginId, {
      autoUpdate: false,
      pinnedVersion: result.version,
    });
    await applyPin(pluginId, result.version);
    await forgetFrameRegistrations([pluginId]);
    pluginLogger.info(`Restored the bundled copy of ${pluginId}`, {
      operation: "plugin_restore_bundled",
    });
    return result;
  });
}

/** Test seam. */
export function resetUploads(): void {
  uploads.clear();
}
