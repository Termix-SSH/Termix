import {
  CAPABILITY_RISK_ORDER,
  getCapabilityInfo,
  type CapabilityRisk,
} from "../../backend/plugins/sdk/capabilities";
import type { PluginEnvVar } from "../../backend/plugins/sdk/docs";
import semver from "semver";
import {
  CHANGE_TYPES,
  type ChangeType,
  type ChangelogChange,
  type ChangelogRelease,
} from "../../backend/plugins/sdk/changelog";
import type {
  PluginAdoption,
  PluginChannel,
  PluginIsolation,
  PluginProvenance,
  PluginSummary,
  PluginUploadPreview,
  RegistryPluginEntry,
  RegistryPluginVersion,
} from "@/api/plugins-api";
import {
  buildIssueUrl,
  describeEnvironment,
  normalizeGitHubRepo,
} from "@/lib/issue-url";
import { isPrerelease } from "@/lib/prerelease";

export type PluginStatus =
  | "running"
  | "disabled"
  | "failed"
  | "blocked"
  | "server"
  | "safeMode"
  | "notRunning";

/** One row of the Plugins tab: what is installed merged with the registry. */
export interface PluginEntry {
  id: string;
  name: string;
  description: string;
  author: string;
  category: string;
  icon?: string;
  repository?: string;
  videoId?: string;
  features: string[];
  /** Docs link: the installed manifest's, else the registry's. */
  docs?: string;
  env: PluginEnvVar[];
  installed: boolean;
  version: string | null;
  latestVersion: string | null;
  /** Newest beta, when one is newer than stable. */
  latestBeta: string | null;
  channel: PluginChannel;
  /** The installed copy is a beta. */
  isBeta: boolean;
  updateAvailable: boolean;
  addedCapabilities: string[];
  versions: RegistryPluginVersion[];
  capabilities: string[];
  status: PluginStatus | null;
  enabled: boolean;
  lastError: string | null;
  autoUpdate: boolean;
  pinnedVersion: string | null;
  bundled: boolean;
  inRegistry: boolean;
  contributes: Record<string, unknown> | null;
  publishedAt: string | null;
  downloads: number | null;
  source: PluginSource;
  /** Installed from a file or folder with no registry signature behind it. */
  unverified: boolean;
  /** The registry it is listed in or was installed from. */
  registryId: string | null;
  registryName: string | null;
  /** A linked server decides whether it runs here. */
  managedByServer: boolean;
  /** Turned off on this linked desktop only. */
  offOnThisDevice: boolean;
  /** A linked desktop may switch it for itself, though the server manages it. */
  deviceToggle: boolean;
  /** Listed, but no release runs on this build. */
  unsupported: boolean;
  /** The Termix range the newest release needs, when this build is too old. */
  needsTermix: string | null;
  /** How it runs, when installed. See PluginSummary.isolation. */
  isolation: PluginIsolation | null;
  /** Build provenance checked when it was downloaded. */
  provenance: PluginProvenance | null;
  /** False for an old official plugin nobody looks after any more. */
  maintained: boolean;
  /** A short message from the registry, like a known problem. */
  notice: string | null;
  /** The community developer who took it over, when signed. */
  adoption: PluginAdoption | null;
}

export type PluginSource =
  "bundled" | "official" | "community" | "custom" | "unverified";

/** A beta newer than what is installed, worth offering with "Try beta". */
export function betaToTry(
  plugin: Pick<PluginEntry, "installed" | "version" | "latestBeta" | "channel">,
): string | null {
  const { latestBeta, version } = plugin;
  if (!plugin.installed || plugin.channel === "beta" || !latestBeta) {
    return null;
  }
  if (!version || !semver.valid(version) || !semver.valid(latestBeta)) {
    return null;
  }
  return semver.gt(latestBeta, version) ? latestBeta : null;
}

/** Where an installed copy came from, as the issue report names it. */
export function pluginSource(summary: PluginSummary): PluginSource {
  if (summary.tier === "unverified") return "unverified";
  if (summary.source === "bundled" || summary.tier === "bundled") {
    return "bundled";
  }
  if (!summary.signedBy) return "unverified";
  return summary.tier === "community" || summary.tier === "custom"
    ? summary.tier
    : "official";
}

export function pluginStatus(summary: PluginSummary): PluginStatus {
  if (summary.runsOnServer) return "server";
  if (summary.state === "failed") return "failed";
  if (summary.state === "blocked") return "blocked";
  if (!summary.enabled) return "disabled";
  if (summary.state === "safe-mode") return "safeMode";
  return summary.state === "active" ? "running" : "notRunning";
}

/** On, even if it could not start. The server tries those again when it starts. */
function isOn(summary: PluginSummary): boolean {
  return (
    summary.enabled || summary.state === "blocked" || summary.state === "failed"
  );
}

/** What a plugin that is not installed has in common, listed or uploaded. */
const NOT_INSTALLED = {
  env: [] as PluginEnvVar[],
  installed: false,
  version: null,
  channel: "stable",
  isBeta: false,
  updateAvailable: false,
  addedCapabilities: [] as string[],
  status: null,
  enabled: false,
  lastError: null,
  autoUpdate: false,
  pinnedVersion: null,
  contributes: null,
  managedByServer: false,
  offOnThisDevice: false,
  deviceToggle: false,
  isolation: null,
  provenance: null,
} satisfies Partial<PluginEntry>;

/** What only the registry knows about an installed plugin. */
function fromRegistry(entry: RegistryPluginEntry | undefined) {
  if (!entry) {
    return {
      category: "",
      latestVersion: null,
      latestBeta: null,
      addedCapabilities: [],
      versions: [],
      inRegistry: false,
      publishedAt: null,
      downloads: null,
      registryName: null,
      maintained: true,
      notice: null,
      adoption: null,
    };
  }
  return {
    category: entry.category ?? "",
    latestVersion: entry.latestVersion ?? null,
    latestBeta: entry.latestBeta ?? null,
    addedCapabilities: entry.addedCapabilities ?? [],
    versions: entry.versions ?? [],
    inRegistry: true,
    publishedAt: latestPublished(entry.versions ?? []),
    downloads: entry.downloads ?? null,
    registryName: entry.registryName ?? null,
    maintained: entry.maintained ?? true,
    notice: entry.notice ?? null,
    adoption: entry.adoption ?? null,
  };
}

/** How it is described: the installed copy's own words, else the registry's. */
function describe(
  summary: PluginSummary,
  entry: RegistryPluginEntry | undefined,
) {
  return {
    description: summary.description ?? entry?.description ?? "",
    author: summary.author ?? entry?.author ?? "",
    icon: summary.icon ?? entry?.icon,
    repository: summary.repository ?? entry?.repository,
    videoId: summary.videoId ?? entry?.videoId,
    features: summary.features?.length
      ? summary.features
      : (entry?.features ?? []),
    docs: summary.docs ?? entry?.docs,
  };
}

/**
 * The server keeps its own copy up to date, and a plugin that is off should
 * not ask for attention. Blocked and failed ones are not off: an update is
 * often the way to get them running again.
 */
function offersUpdate(
  summary: PluginSummary,
  entry: RegistryPluginEntry | undefined,
): boolean {
  if (summary.runsOnServer) return false;
  if (!isOn(summary)) return false;
  return entry?.updateAvailable ?? false;
}

function installedRow(
  summary: PluginSummary,
  entry: RegistryPluginEntry | undefined,
): PluginEntry {
  const source = pluginSource(summary);
  const capabilities = summary.capabilities ?? [];
  const managedByServer = summary.managedByServer ?? false;
  const offOnThisDevice = summary.offOnThisDevice ?? false;
  return {
    id: summary.id,
    name: summary.name,
    ...describe(summary, entry),
    ...fromRegistry(entry),
    env: summary.env ?? [],
    installed: true,
    version: summary.version,
    channel: summary.channel ?? entry?.channel ?? "stable",
    isBeta: isPrerelease(summary.version),
    updateAvailable: offersUpdate(summary, entry),
    capabilities,
    status: pluginStatus(summary),
    enabled: isOn(summary),
    lastError: summary.lastError ?? null,
    autoUpdate: summary.autoUpdate ?? entry?.autoUpdate ?? false,
    pinnedVersion: summary.pinnedVersion ?? entry?.pinnedVersion ?? null,
    bundled: entry?.bundled ?? summary.tier === "bundled",
    contributes: (summary.contributes as Record<string, unknown>) ?? null,
    source,
    unverified: source === "unverified",
    registryId: entry?.registryId ?? summary.registryId ?? null,
    managedByServer,
    offOnThisDevice,
    deviceToggle:
      managedByServer &&
      (offOnThisDevice || !capabilities.includes("sync:provide")),
    unsupported: false,
    needsTermix: null,
    isolation: summary.isolation ?? null,
    provenance: summary.provenance ?? null,
  };
}

function listedRow(entry: RegistryPluginEntry): PluginEntry {
  const latest =
    entry.versions.find((v) => v.version === entry.latestVersion) ??
    entry.versions[0];
  const unsupported = entry.latestVersion === null;
  return {
    ...NOT_INSTALLED,
    ...fromRegistry(entry),
    addedCapabilities: [],
    id: entry.id,
    name: entry.name,
    description: entry.description,
    author: entry.author,
    icon: entry.icon,
    repository: entry.repository,
    videoId: entry.videoId,
    features: entry.features ?? [],
    docs: entry.docs,
    capabilities: latest?.capabilities ?? [],
    bundled: entry.bundled,
    source: entry.tier ?? "official",
    unverified: false,
    registryId: entry.registryId ?? "official",
    unsupported,
    needsTermix: unsupported
      ? (entry.versions.find((v) => v.needsTermix)?.needsTermix ?? null)
      : null,
  };
}

/** Installed plugins first, then the listed ones nobody installed. */
export function mergePlugins(
  installed: PluginSummary[],
  registry: RegistryPluginEntry[] | null,
): PluginEntry[] {
  const listed = new Map((registry ?? []).map((entry) => [entry.id, entry]));
  const rows = installed.map((summary) => {
    const entry = listed.get(summary.id);
    listed.delete(summary.id);
    return installedRow(summary, entry);
  });
  return [...rows, ...[...listed.values()].map(listedRow)];
}

/** A row for a file that was uploaded but not installed yet. */
export function uploadEntry(preview: PluginUploadPreview): PluginEntry {
  return {
    ...NOT_INSTALLED,
    id: preview.id,
    name: preview.name,
    description: preview.description,
    author: preview.author,
    features: preview.features ?? [],
    category: "",
    installed: preview.replaces !== null,
    version: preview.replaces,
    latestVersion: preview.version,
    latestBeta: null,
    isBeta: isPrerelease(preview.replaces),
    versions: [],
    capabilities: preview.capabilities,
    bundled: false,
    inRegistry: false,
    publishedAt: null,
    downloads: null,
    source: "unverified",
    unverified: true,
    registryId: null,
    registryName: null,
    unsupported: false,
    needsTermix: null,
    maintained: true,
    notice: null,
    adoption: null,
  };
}

function latestPublished(versions: RegistryPluginVersion[]): string | null {
  const dates = versions
    .map((v) => v.publishedAt)
    .filter((d): d is string => Boolean(d))
    .sort();
  return dates.at(-1) ?? null;
}

/** Most downloaded first, then by name. */
export function byDownloads(rows: PluginEntry[]): PluginEntry[] {
  return [...rows].sort(
    (a, b) =>
      (b.downloads ?? -1) - (a.downloads ?? -1) || a.name.localeCompare(b.name),
  );
}

export function matchesQuery(row: PluginEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    row.name.toLowerCase().includes(q) ||
    row.description.toLowerCase().includes(q) ||
    row.features.some((f) => f.toLowerCase().includes(q)) ||
    row.id.includes(q)
  );
}

export function categoriesOf(rows: PluginEntry[]): string[] {
  return [...new Set(rows.map((row) => row.category).filter(Boolean))].sort();
}

export function capabilityRisk(capability: string): CapabilityRisk {
  return getCapabilityInfo(capability)?.risk ?? "medium";
}

/** Worst first, the order the consent copy is read in. */
export function orderByRisk(capabilities: string[]): string[] {
  return [...capabilities].sort(
    (a, b) =>
      CAPABILITY_RISK_ORDER.indexOf(capabilityRisk(a)) -
      CAPABILITY_RISK_ORDER.indexOf(capabilityRisk(b)),
  );
}

export function isSevere(capability: string): boolean {
  const risk = capabilityRisk(capability);
  return risk === "critical" || risk === "high";
}

/** Contribution kinds worth naming in "Adds to Termix", with a count each. */
const CONTRIBUTION_KINDS = [
  "tabs",
  "panels",
  "dashboardCards",
  "actions",
  "protocols",
  "auth",
  "settings",
  "hostCapability",
  "permissions",
  "keybindingActions",
  "syncEntities",
] as const;

type ContributionKind = (typeof CONTRIBUTION_KINDS)[number];

export function describeContributions(
  contributes: Record<string, unknown> | null,
): Array<{ kind: ContributionKind; count: number }> {
  if (!contributes) return [];
  const result: Array<{ kind: ContributionKind; count: number }> = [];
  for (const kind of CONTRIBUTION_KINDS) {
    const value = contributes[kind];
    if (value === undefined || value === null || value === false) continue;
    if (Array.isArray(value)) {
      if (value.length > 0) result.push({ kind, count: value.length });
      continue;
    }
    if (kind === "auth" && typeof value === "object") {
      const auth = value as {
        loginMethods?: unknown[];
        secondFactors?: unknown[];
      };
      const count =
        (auth.loginMethods?.length ?? 0) + (auth.secondFactors?.length ?? 0);
      if (count > 0) result.push({ kind, count });
      continue;
    }
    result.push({ kind, count: 1 });
  }
  return result;
}

/** 1234 reads as 1.2k, so the number stays a rough ranking. */
export function formatCount(count: number): string {
  if (count < 1000) return String(count);
  if (count < 1_000_000) {
    return `${(count / 1000).toFixed(count < 10_000 ? 1 : 0)}k`;
  }
  return `${(count / 1_000_000).toFixed(1)}M`;
}

/**
 * A new bug report on the plugin's own repo with what a maintainer asks first
 * already filled in. Official plugins use the org bug form and the plugin
 * template ships the same one. Null when the repository is not on GitHub.
 */
export function reportIssueUrl(
  plugin: Pick<
    PluginEntry,
    | "id"
    | "repository"
    | "version"
    | "latestVersion"
    | "status"
    | "source"
    | "lastError"
  >,
  termixVersion?: string,
): string | null {
  const repo = normalizeGitHubRepo(plugin.repository);
  if (!repo) return null;
  const version = plugin.version ?? plugin.latestVersion ?? "not installed";
  const state = `Plugin ${plugin.id}, ${plugin.source}, ${plugin.status ?? "not installed"}`;
  return buildIssueUrl(repo, {
    template: "bug_report.yml",
    fields: {
      "termix-version": termixVersion,
      "plugin-version": version,
      environment: `${describeEnvironment()}
${state}`,
      logs: plugin.lastError,
    },
  });
}

/**
 * Beta feedback on the plugin's own repo, through the org beta form. Null when
 * the repository is not on GitHub.
 */
export function betaFeedbackUrl(
  plugin: Pick<PluginEntry, "id" | "repository" | "version" | "lastError">,
  termixVersion?: string,
): string | null {
  const repo = normalizeGitHubRepo(plugin.repository);
  if (!repo) return null;
  return buildIssueUrl(repo, {
    template: "beta_feedback.yml",
    fields: {
      "termix-version": termixVersion,
      "plugin-version": plugin.version,
      environment: describeEnvironment(),
      logs: plugin.lastError,
    },
  });
}

/** A new feature request on the plugin's own repo, or null when not on GitHub. */
export function requestFeatureUrl(
  plugin: Pick<PluginEntry, "repository">,
): string | null {
  const repo = normalizeGitHubRepo(plugin.repository);
  if (!repo) return null;
  return buildIssueUrl(repo, { template: "feature_request.yml" });
}

/** One version in a plugin's release notes. */
export interface ReleaseRow {
  version: string;
  date: string | null;
  summary?: string;
  changes: ChangelogChange[];
  /** False only for a registry version this build cannot run. */
  compatible: boolean;
  releaseNotesUrl?: string;
}

/**
 * The registry's versions and the installed copy's CHANGELOG.md as one list,
 * newest first. The installed copy's notes win for a version in both.
 */
export function mergeReleaseNotes(
  versions: RegistryPluginVersion[],
  local: ChangelogRelease[],
): ReleaseRow[] {
  const rows = new Map<string, ReleaseRow>();
  for (const v of versions) {
    rows.set(v.version, {
      version: v.version,
      date: v.publishedAt ?? null,
      summary: v.notes?.summary,
      changes: v.notes?.changes ?? [],
      compatible: v.compatible,
      releaseNotesUrl: v.releaseNotesUrl,
    });
  }
  for (const release of local) {
    const row = rows.get(release.version);
    rows.set(release.version, {
      version: release.version,
      date: release.date ?? row?.date ?? null,
      summary: release.summary ?? row?.summary,
      changes:
        release.changes.length > 0 ? release.changes : (row?.changes ?? []),
      compatible: row?.compatible ?? true,
      releaseNotesUrl: row?.releaseNotesUrl,
    });
  }
  return [...rows.values()].sort((a, b) =>
    semver.valid(a.version) && semver.valid(b.version)
      ? semver.rcompare(a.version, b.version)
      : 0,
  );
}

/** The changes of one release grouped by type, in the changelog's order. */
export function groupChanges(
  changes: ChangelogChange[],
): Array<{ type: ChangeType; items: string[] }> {
  const groups: Array<{ type: ChangeType; items: string[] }> = [];
  for (const type of CHANGE_TYPES) {
    const items = changes.filter((c) => c.type === type).map((c) => c.text);
    if (items.length > 0) groups.push({ type, items });
  }
  return groups;
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/** The embed address for a video id, or null for anything that is not one. */
export function youtubeEmbedUrl(videoId: string | undefined): string | null {
  return videoId && YOUTUBE_ID.test(videoId)
    ? `https://www.youtube-nocookie.com/embed/${videoId}?rel=0`
    : null;
}

/** True when SourceBadge draws something, so lists can skip the empty slot. */
export function hasSourceBadge(source: string): boolean {
  return source === "community" || source === "custom";
}

/** Only http(s) URLs may be rendered as clickable external links. */
export function safeExternalUrl(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}
