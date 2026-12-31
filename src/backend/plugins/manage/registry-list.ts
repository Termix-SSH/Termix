// The registry listing merged with what is installed here.

import semver from "semver";
import { getPluginRuntime } from "../runtime.js";
import {
  OFFICIAL_REGISTRY_ID,
  canRunRelease,
  communitySource,
  fetchRegistryIndex,
  channelReleases,
  getRegistryStatus,
  latestOnChannel,
  neededTermix,
  type AdoptionClaim,
  type PluginChannel,
  type RegistryIndex,
  type RegistryPlugin,
  type RegistrySource,
  type RegistryTier,
} from "../registry-index.js";
import { listSources, pinnedKeyOf } from "../registries.js";
import {
  readDownloadCounts,
  refreshDownloadCounts,
} from "../download-counts.js";
import {
  adoptedInto,
  isMaintained,
  isRetiredEntry,
  verifiedAdoption,
} from "../lifecycle.js";
import { revocationReason } from "../revocation-state.js";
import {
  parseReleaseNotes,
  type ReleaseNotes,
} from "@termix-ssh/plugin-sdk/changelog";
import {
  addedCapabilities,
  channelOf,
  isLinkedDesktop,
  repos,
} from "./common.js";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import type { PluginRecord } from "../../database/repositories/plugin-repository.js";
import { getErrorMessage } from "../../utils/error-message.js";

interface RegistryListingSource {
  id: string;
  name: string;
  tier: RegistryTier;
  url: string;
  lastCheckedAt: string | null;
  error: string | null;
  plugins: number;
}

interface RegistryListing {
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

interface ListedAdoption {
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
export async function keyChanged(
  source: RegistrySource,
  index: RegistryIndex,
): Promise<boolean> {
  if (source.tier !== "custom" || !index.publicKey) return false;
  return index.publicKey !== (await pinnedKeyOf(source.id));
}

export const KEY_CHANGED_MESSAGE =
  "the registry now names a different signing key; add it again to trust the new key";

/**
 * Ids only the official registry may offer: what ships in the image and what
 * the official index lists. Other registries can never take them over.
 */
export function reservedIds(official: RegistryIndex | null): Set<string> {
  const ids = new Set(getPluginRuntime().loader.bundledIds());
  for (const plugin of official?.plugins ?? []) ids.add(plugin.id);
  return ids;
}

/** What is installed here of a listed plugin, and what it could update to. */
function describeInstalled(
  plugin: RegistryPlugin,
  record: PluginRecord | undefined,
  manifest: Pick<PluginManifest, "version" | "capabilities"> | undefined,
) {
  const channel = channelOf(record);
  const latest = latestOnChannel(plugin, channel);
  const latestBeta = plugin.prereleases.find((entry) => canRunRelease(entry));
  const installed = manifest?.version ?? record?.version ?? null;
  const update =
    installed &&
    latest &&
    semver.valid(installed) &&
    semver.gt(latest.version, installed)
      ? latest
      : null;
  return {
    latestVersion: latest?.version ?? null,
    latestBeta: latestBeta?.version ?? null,
    channel,
    installed: Boolean(record),
    installedVersion: record ? installed : null,
    updateAvailable: Boolean(record && update),
    addedCapabilities: update
      ? addedCapabilities(manifest?.capabilities ?? [], update.capabilities)
      : [],
    pinnedVersion: record?.pinnedVersion ?? null,
    autoUpdate: Boolean(record?.autoUpdate),
  };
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
      error = getErrorMessage(result.reason);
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
        ...describeInstalled(
          plugin,
          records.get(plugin.id),
          loader.get(plugin.id)?.manifest,
        ),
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

/** A registry version's Markdown notes, parsed. Undefined when empty. */
export function readReleaseNotes(
  markdown: string | undefined,
): ReleaseNotes | undefined {
  if (!markdown) return undefined;
  const { summary, changes } = parseReleaseNotes(markdown);
  if (!summary && changes.length === 0) return undefined;
  return { ...(summary ? { summary } : {}), changes };
}
