/**
 * Installing, updating, uninstalling and switching plugins at runtime.
 *
 * Plugins come from the official registry, plus the community and custom
 * registries an admin turned on (see registries.ts). With developer mode on,
 * an admin can also install a .tmxplug from a file; that skips the download,
 * sha256 and signature checks and stays marked unverified. Termix ships no
 * plugins; ones staged in dist/plugins (development and test runs) can still
 * be uninstalled: their files are deleted and the id is recorded in the
 * settings table, so the staged copy is ignored from then on.
 */

import crypto from "node:crypto";
import { isBuiltInFeatureId } from "../features/list.js";
import fs from "node:fs";
import path from "node:path";
import semver from "semver";
import { pluginLogger } from "../utils/logger.js";
import { isLegacyPlugin, isOfficialPlugin } from "./isolation.js";
import { isDefaultLookPlugin } from "./bundled-index.js";
import { mayRunInSafeMode } from "./safe-mode.js";
import {
  activatePlugin,
  deactivatePlugin,
  getPluginRuntime,
  registerLoadedPlugins,
  unloadPlugin,
} from "./index.js";
import type { LoadedPlugin, PluginLoader } from "./loader.js";
import {
  getBundledPluginsDir,
  getPluginDataDir,
  getPluginsDir,
  getUnpackedPluginsDir,
} from "./paths.js";
import {
  OFFICIAL_REGISTRY_ID,
  canRunRelease,
  communitySource,
  downloadRelease,
  fetchRegistryIndex,
  channelReleases,
  findRelease,
  getDownloadsDir,
  getRegistryStatus,
  isApiCompatible,
  latestOnChannel,
  neededTermix,
  officialSource,
  parsePluginChannel,
  PROVENANCE_SUFFIX,
  type AdoptionClaim,
  type PluginChannel,
  type RegistryIndex,
  type RegistryPlugin,
  type RegistrySource,
  type RegistryTier,
  type RegistryVersion,
} from "./registry-index.js";
import {
  findSource,
  listSources,
  loadCustomRegistryKeys,
  pinnedKeyOf,
} from "./registries.js";
import { invalidatePluginPermissionCache } from "./permissions.js";
import { moveWithRetry } from "./fs-retry.js";
import {
  readDownloadCounts,
  refreshDownloadCounts,
} from "./download-counts.js";
import {
  listArtifactMigrations,
  readArtifactManifest,
  sameCapabilities,
} from "./artifact-manifest.js";
import {
  adoptedInto,
  isMaintained,
  isRetiredEntry,
  verifiedAdoption,
} from "./lifecycle.js";
import { revocationReason } from "./revocation-state.js";
import { checksum as migrationChecksum } from "./migrations.js";
import { resolveDatabaseDialect } from "../database/db/dialect.js";
import {
  parseManifest,
  pluginFeatures,
  type PluginManifest,
} from "./manifest.js";
import { requireSignedPlugins, verifyAnyTrusted } from "./trust.js";
import {
  parseChangelog,
  parseReleaseNotes,
  type ChangelogRelease,
  type ReleaseNotes,
} from "@termix-ssh/plugin-sdk/changelog";

const UNINSTALLED_KEY = "plugins_uninstalled";
const DEVELOPER_MODE_KEY = "plugins_developer_mode";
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

let queue: Promise<unknown> = Promise.resolve();

/** One change at a time: dependencies make concurrent changes unsafe. */
export function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

async function repos() {
  return import("../database/repositories/factory.js");
}

/**
 * What a plugin's frame registered is saved per user and replayed at boot. It
 * describes the copy that ran, so it goes when the plugin stops or another
 * copy loads; the frame saves it again the next time it starts.
 */
async function forgetFrameRegistrations(pluginIds: string[]): Promise<void> {
  try {
    const { createCurrentFrameRegistrationRepository } = await repos();
    const repository = createCurrentFrameRegistrationRepository();
    for (const id of new Set(pluginIds)) await repository.deleteByPluginId(id);
  } catch (error) {
    pluginLogger.warn("Could not clear saved frame registrations", {
      operation: "plugin_frame_registrations_clear",
      error: error instanceof Error ? error.message : String(error),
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

async function writeUninstalled(ids: Set<string>): Promise<void> {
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
      `Could not read stored plugin choices: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { operation: "plugin_init" },
    );
  }
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

function isBundledOnDisk(pluginId: string): boolean {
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
async function removeUserFolder(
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
async function removeShippedCopy(pluginId: string): Promise<void> {
  const root = getBundledPluginsDir();
  const dir = path.join(root, pluginId);
  if (!isStrictlyInside(root, dir)) return;
  try {
    await fs.promises.rm(dir, { recursive: true, force: true });
  } catch (error) {
    pluginLogger.warn(
      `Could not delete the shipped copy of ${pluginId}, it stays ignored: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { operation: "plugin_uninstall" },
    );
  }
}

export async function isLinkedDesktop(): Promise<boolean> {
  if (process.env.ELECTRON_EMBEDDED !== "true") return false;
  const { getLink } = await import("../sync/client/link-store.js");
  return Boolean(await getLink());
}

function channelOf(record: { channel?: string | null } | null | undefined) {
  return parsePluginChannel(record?.channel) ?? "stable";
}

function addedCapabilities(
  current: readonly string[],
  next: readonly string[],
): string[] {
  const have = new Set(current);
  return next.filter((capability) => !have.has(capability));
}

export interface RegistryListingSource {
  id: string;
  name: string;
  tier: RegistryTier;
  url: string;
  lastCheckedAt: string | null;
  error: string | null;
  plugins: number;
}

export interface RegistryListing {
  /** The official registry, kept for older clients. */
  registry: ReturnType<typeof getRegistryStatus> & { id: string };
  /** Every registry read for this listing, official first. */
  registries: RegistryListingSource[];
  /** A linked desktop runs what its server runs, so nothing here can change. */
  managedByServer: boolean;
  plugins: Array<{
    id: string;
    registryId: string;
    registryName: string;
    tier: RegistryTier;
    name: string;
    description: string;
    author: string;
    category: string;
    repository?: string;
    icon?: string;
    videoId?: string;
    features: string[];
    docs?: string;
    contributes: string[];
    versions: Array<{
      version: string;
      prerelease: boolean;
      compatible: boolean;
      /** The Termix range this version needs, when this build is too old. */
      needsTermix: string | null;
      capabilities: string[];
      publishedAt?: string;
      releaseNotesUrl?: string;
      notes?: ReleaseNotes;
      size: number;
    }>;
    /** Newest release on the plugin's channel. */
    latestVersion: string | null;
    /** Newest compatible beta, when one is newer than stable. */
    latestBeta: string | null;
    channel: PluginChannel;
    installed: boolean;
    installedVersion: string | null;
    updateAvailable: boolean;
    addedCapabilities: string[];
    pinnedVersion: string | null;
    autoUpdate: boolean;
    bundled: boolean;
    /** See download-counts.ts for what this number does and does not mean. */
    downloads: number | null;
    /** False for an official plugin that is no longer maintained. */
    maintained: boolean;
    /** A short message from the registry, like a known security problem. */
    notice: string | null;
    /** A community developer took this official plugin over (signed). */
    adoption: ListedAdoption | null;
  }>;
}

export interface ListedAdoption {
  registryId: string;
  repository: string;
  developer: string;
  /** Newest release from them that runs here, when their index was read. */
  version: string | null;
  capabilities: string[];
  /** This server runs their copy now; switching goes back to official. */
  active: boolean;
}

/** A custom registry whose index now names another key than the pinned one. */
async function keyChanged(
  source: RegistrySource,
  index: RegistryIndex,
): Promise<boolean> {
  if (source.tier !== "custom" || !index.publicKey) return false;
  return index.publicKey !== (await pinnedKeyOf(source.id));
}

const KEY_CHANGED_MESSAGE =
  "the registry now names a different signing key; add it again to trust the new key";

/**
 * Ids only the official registry may offer: what ships in the image and what
 * the official index lists. Other registries can never take them over.
 */
function reservedIds(official: RegistryIndex | null): Set<string> {
  const ids = new Set(getPluginRuntime().loader.bundledIds());
  for (const plugin of official?.plugins ?? []) ids.add(plugin.id);
  return ids;
}

export async function listRegistry(
  options: { force?: boolean } = {},
): Promise<RegistryListing> {
  const sources = await listSources();
  const results = await Promise.allSettled(
    sources.map((source) => fetchRegistryIndex(source, options)),
  );
  const official = results[0];
  if (official.status === "rejected") throw official.reason;

  const { createCurrentPluginRepository } = await repos();
  const records = new Map(
    (await createCurrentPluginRepository().listAll()).map((r) => [r.id, r]),
  );
  await refreshDownloadCounts(options.force);
  const counts = new Map(
    await Promise.all(
      sources
        .filter((source) => source.tier !== "custom")
        .map(
          async (source) =>
            [source.id, await readDownloadCounts(source.id)] as const,
        ),
    ),
  );
  const { loader } = getPluginRuntime();
  const shipped = loader.bundledIds();
  const reserved = reservedIds(official.value);
  const officialById = new Map(
    official.value.plugins.map((plugin) => [plugin.id, plugin]),
  );

  const registries: RegistryListingSource[] = [];
  // Per id, every registry that lists it, in source order.
  const offers = new Map<
    string,
    Array<{ source: RegistrySource; plugin: RegistryPlugin }>
  >();
  for (let i = 0; i < sources.length; i++) {
    const source = sources[i];
    const result = results[i];
    const status = getRegistryStatus(source);
    let error = status.error;
    let listed = 0;
    if (result.status === "fulfilled") {
      if (await keyChanged(source, result.value)) {
        error = KEY_CHANGED_MESSAGE;
      } else {
        for (const plugin of result.value.plugins) {
          if (
            source.tier !== "official" &&
            reserved.has(plugin.id) &&
            !adoptedInto(officialById.get(plugin.id), source.id, plugin)
          ) {
            continue;
          }
          if (isRetiredEntry(plugin, source.tier)) continue;
          const list = offers.get(plugin.id) ?? [];
          list.push({ source, plugin });
          offers.set(plugin.id, list);
          listed++;
        }
      }
    } else {
      error =
        result.reason instanceof Error
          ? result.reason.message
          : String(result.reason);
    }
    registries.push({
      id: source.id,
      name:
        result.status === "fulfilled" && result.value.name
          ? result.value.name
          : source.name,
      tier: source.tier,
      url: source.url,
      lastCheckedAt: status.lastCheckedAt,
      error,
      plugins: listed,
    });
  }

  const chosen: Array<{ source: RegistrySource; plugin: RegistryPlugin }> = [];
  for (const [id, list] of offers) {
    // An installed plugin is always shown from the registry it came from.
    const from = records.get(id)?.registryId;
    chosen.push(list.find((offer) => offer.source.id === from) ?? list[0]);
  }
  const adoptions = await listAdoptions(officialById, records);

  return {
    registry: { id: OFFICIAL_REGISTRY_ID, ...getRegistryStatus() },
    registries,
    managedByServer: await isLinkedDesktop(),
    plugins: chosen.map(({ source, plugin }) => {
      const record = records.get(plugin.id);
      const live = loader.get(plugin.id);
      const channel = channelOf(record);
      const latest = latestOnChannel(plugin, channel);
      const latestBeta =
        plugin.prereleases.find((entry) => canRunRelease(entry)) ?? null;
      const installedVersion =
        live?.manifest.version ?? record?.version ?? null;
      const updateAvailable = Boolean(
        installedVersion &&
        latest &&
        semver.valid(installedVersion) &&
        semver.gt(latest.version, installedVersion),
      );
      return {
        id: plugin.id,
        registryId: source.id,
        registryName: registries.find((entry) => entry.id === source.id)!.name,
        tier: source.tier,
        name: plugin.name,
        description: plugin.description,
        author: plugin.author,
        category: plugin.category,
        repository: plugin.repository,
        icon: plugin.icon,
        videoId: plugin.videoId,
        features: plugin.features,
        docs: plugin.docs,
        contributes: plugin.contributes,
        versions: channelReleases(plugin, "beta").map((entry) => ({
          version: entry.version,
          prerelease: Boolean(entry.prerelease),
          compatible: canRunRelease(entry),
          needsTermix: neededTermix(entry),
          capabilities: entry.capabilities,
          publishedAt: entry.publishedAt,
          releaseNotesUrl: entry.releaseNotesUrl,
          notes: readReleaseNotes(entry.notes),
          size: entry.size,
        })),
        latestVersion: latest?.version ?? null,
        latestBeta: latestBeta?.version ?? null,
        channel,
        installed: Boolean(record),
        installedVersion: record ? installedVersion : null,
        updateAvailable: Boolean(record) && updateAvailable,
        addedCapabilities:
          updateAvailable && latest
            ? addedCapabilities(
                live?.manifest.capabilities ?? [],
                latest.capabilities,
              )
            : [],
        pinnedVersion: record?.pinnedVersion ?? null,
        autoUpdate: Boolean(record?.autoUpdate),
        bundled: shipped.has(plugin.id),
        downloads: counts.get(source.id)?.get(plugin.id) ?? null,
        // Another registry lists an official id only for whoever took it over.
        maintained: isMaintained(plugin, source.tier),
        notice: plugin.notice ?? null,
        adoption: adoptions.get(plugin.id) ?? null,
      };
    }),
  };
}

/**
 * The signed hand offs of official plugins, with the new maintainer's
 * newest release. Their registry is read even when it is off in the list,
 * since the admin only installs from it by pressing Switch.
 */
async function listAdoptions(
  officialById: ReadonlyMap<string, RegistryPlugin>,
  records: ReadonlyMap<string, { registryId?: string | null }>,
): Promise<Map<string, ListedAdoption>> {
  const out = new Map<string, ListedAdoption>();
  const claims = [...officialById.values()]
    .map((plugin) => ({ plugin, claim: verifiedAdoption(plugin) }))
    .filter(
      (item): item is { plugin: RegistryPlugin; claim: AdoptionClaim } =>
        item.claim !== null,
    );
  if (claims.length === 0) return out;
  let index: RegistryIndex | null = null;
  try {
    index = await fetchRegistryIndex(communitySource());
  } catch {
    // Shown without a version; Switch reports the error.
  }
  for (const { plugin, claim } of claims) {
    const theirs = index?.plugins.find(
      (entry) => entry.id === plugin.id && entry.repository === claim.repo,
    );
    const release = theirs ? latestOnChannel(theirs, "stable") : null;
    const active = records.get(plugin.id)?.registryId === claim.registry;
    const revoked =
      release &&
      revocationReason({
        id: plugin.id,
        version: release.version,
        signedTier: "community",
      });
    // A revoked copy is not offered, but someone on it can still go back.
    if (revoked && !active) continue;
    out.set(plugin.id, {
      registryId: claim.registry,
      repository: claim.repo,
      developer: claim.developer,
      version: release?.version ?? null,
      capabilities: release?.capabilities ?? [],
      active,
    });
  }
  return out;
}

async function removeArtifactFiles(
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
async function holdDangerousGrants(
  plugin: LoadedPlugin,
  missing: string[],
  userId: string,
): Promise<string[]> {
  const { createHold, getHoldSettings, listHolds, needsHold } =
    await import("../auth/admin-holds.js");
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
async function grantDeclared(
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

type SwapSource =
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
async function swapIn(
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

async function restorePrevious(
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

async function recordState(
  pluginId: string,
  state: string,
  lastError: string | null,
): Promise<void> {
  const { createCurrentPluginRepository } = await repos();
  await createCurrentPluginRepository().update(pluginId, { state, lastError });
}

/** Starts a plugin and records how it went. Never throws on a failed start. */
async function startAndRecord(pluginId: string): Promise<string> {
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

async function enabledIds(): Promise<Set<string>> {
  const { createCurrentPluginRepository } = await repos();
  return new Set(
    (await createCurrentPluginRepository().listAll())
      .filter((record) => record.state === "enabled")
      .map((record) => record.id),
  );
}

/** Hard dependencies to start first, deepest first. */
function dependencyChain(pluginId: string): {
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
function dependentChain(pluginId: string, enabled: Set<string>): string[] {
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
const STOPPED_WITH = "stopped with ";

async function stoppedWith(pluginId: string): Promise<string[]> {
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

function assertConsent(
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

function unreachable(error: unknown): PluginManageError {
  return new PluginManageError(
    `Could not reach the plugin registry: ${
      error instanceof Error ? error.message : String(error)
    }`,
    502,
    "REGISTRY_UNREACHABLE",
  );
}

async function requireRelease(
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
function tierFor(plugin: LoadedPlugin, source: RegistrySource): string {
  if (source.tier === "official" && plugin.source === "bundled") {
    return "bundled";
  }
  return source.tier;
}

/** The version to hold at: an explicit pick that is not the newest. */
function pinFor(
  release: RegistryVersion,
  latest: RegistryVersion | null,
  requested: string | undefined,
): string | null {
  if (!requested) return null;
  return latest && latest.version === release.version ? null : release.version;
}

async function applyPin(pluginId: string, pin: string | null): Promise<void> {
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

async function updateUnlocked(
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
async function assertSwitch(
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
function assertNotRevoked(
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
async function assertNoNewerData(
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

/**
 * A linked desktop gets plugin updates through its sync provider. If that
 * provider is an official API 1 copy, it never runs, so nothing would ever
 * update it and the desktop can't sync. It comes from the official registry
 * instead. An API 1 plugin had all of core's reach, so the capabilities of
 * its API 2 version are granted as asked.
 */
export function updateStuckSyncProvider(): Promise<string[]> {
  return serialized(async () => {
    if (!(await isLinkedDesktop())) return [];
    const { loader } = getPluginRuntime();
    const stuck = loader
      .list()
      .filter(
        (plugin) =>
          plugin.manifest.capabilities.includes("sync:provide") &&
          isLegacyPlugin(plugin) &&
          isOfficialPlugin(plugin),
      );
    const updated: string[] = [];
    for (const plugin of stuck) {
      try {
        let done: { id: string; version: string };
        try {
          done = await updateUnlocked(plugin.id, { userId: null });
        } catch (error) {
          if (
            !(error instanceof PluginManageError) ||
            error.code !== "CAPABILITIES_ADDED"
          ) {
            throw error;
          }
          done = await updateUnlocked(plugin.id, {
            userId: null,
            acceptCapabilities: true,
            capabilities: error.details?.capabilities as string[],
          });
        }
        updated.push(done.id);
      } catch (error) {
        pluginLogger.warn(
          `Could not update ${plugin.id}, which this desktop needs to sync: ${
            error instanceof Error ? error.message : String(error)
          }`,
          { operation: "plugin_update" },
        );
      }
    }
    return updated;
  });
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
    const { loader } = getPluginRuntime();
    // An official plugin still on an API 1 build can't run at all, so it
    // gets its update even with auto-update off.
    const stuckOnApi1 = (id: string, tier: string) => {
      const live = loader.get(id);
      return tier === "official" && !!live && isLegacyPlugin(live);
    };
    for (const entry of listing.plugins) {
      if (!entry.updateAvailable || entry.pinnedVersion) continue;
      if (
        options.onlyAutoUpdate &&
        !entry.autoUpdate &&
        !stuckOnApi1(entry.id, entry.tier)
      ) {
        continue;
      }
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
  if (shipped && isDefaultLookPlugin(pluginId)) {
    throw new PluginManageError(
      "The default look cannot be uninstalled",
      409,
      "DEFAULT_LOOK",
    );
  }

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

  const { removePluginData } = await import("./data.js");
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

const MAX_CHANGELOG_BYTES = 512 * 1024;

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

async function directorySize(dir: string): Promise<number> {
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
  const { describePluginTables } = await import("./data.js");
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
    const { removePluginData } = await import("./data.js");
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

async function clearUploads(now = Infinity): Promise<void> {
  for (const [token, upload] of uploads) {
    if (upload.expiresAt > now) continue;
    uploads.delete(token);
    await fs.promises.rm(upload.file, { force: true });
  }
}

export interface UploadPreview {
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
function checkUploadSignature(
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

function validateUpload(buffer: Buffer): PluginManifest {
  let raw: Record<string, unknown>;
  try {
    raw = readArtifactManifest(buffer);
  } catch (error) {
    throw new PluginManageError(
      error instanceof Error ? error.message : String(error),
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
        error instanceof Error ? error.message : String(error),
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
