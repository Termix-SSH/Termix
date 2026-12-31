import semver from "semver";
import { databaseLogger } from "../logging/logger.js";
import { fetchWithProxy } from "../network/proxy-agent.js";
import { getErrorMessage } from "../utils/error-message.js";
import { ExpiringMap } from "../utils/expiring-map.js";
import type { GitHubAPIResponse, GitHubRelease } from "../../types/index.js";

const CACHE_MS = 30 * 60_000;
const githubCache = new ExpiringMap<{ data: unknown; at: number }>(
  CACHE_MS,
  100,
);

const TIMEOUT_MS = 10_000;
const FAILURE_CACHE_MS = 5 * 60_000;
// Offline servers get asked on every page load, and each try could wait for
// the whole timeout.
const failures = new ExpiringMap<UpdateCheckError>(FAILURE_CACHE_MS, 100);
let reachable = true;

/** GitHub could not be asked. Already logged, once until it works again. */
export class UpdateCheckError extends Error {
  constructor(cause: unknown) {
    super("Could not check GitHub for releases", { cause });
    this.name = "UpdateCheckError";
  }
}

/**
 * A release tag or version as full semver, keeping any prerelease part:
 * "v2.8" is 2.8.0 and "v26.11.0-beta.2" stays a prerelease.
 */
export function normalizeVersion(version: string | undefined): string | null {
  const match = String(version || "").match(
    /(\d+)\.(\d+)(?:\.(\d+))?(-[0-9A-Za-z.-]+)?/,
  );
  if (!match) return null;
  const normalized = `${match[1]}.${match[2]}.${match[3] || 0}${match[4] || ""}`;
  return semver.valid(normalized);
}

export function isPrereleaseVersion(version: string | undefined): boolean {
  const normalized = normalizeVersion(version);
  return Boolean(normalized && semver.prerelease(normalized));
}

export function compareSemver(
  a: string | undefined,
  b: string | undefined,
): number | null {
  const parsedA = normalizeVersion(a);
  const parsedB = normalizeVersion(b);
  if (!parsedA || !parsedB) return null;
  return semver.compare(parsedA, parsedB);
}

const GITHUB_API_BASE = "https://api.github.com";
export const REPO_OWNER = "Termix-SSH";
export const REPO_NAME = "Termix";

export async function fetchGitHubAPI<T>(
  endpoint: string,
  cacheKey: string,
): Promise<GitHubAPIResponse<T>> {
  const cachedEntry = githubCache.get(cacheKey);
  if (cachedEntry) {
    return {
      data: cachedEntry.data as T,
      cached: true,
      cache_age: Date.now() - cachedEntry.at,
    };
  }

  const failed = failures.get(cacheKey);
  if (failed) throw failed;

  try {
    const url = `${GITHUB_API_BASE}${endpoint}`;
    // The proxy agent comes from the undici package, so the request must go
    // through that package's fetch too. Node's built-in fetch bundles its own
    // undici and refuses the agent ("invalid onRequestStart method").
    const response = await fetchWithProxy(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "TermixUpdateChecker/1.0",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(
        `GitHub API error: ${response.status} ${response.statusText}`,
      );
    }

    const data = (await response.json()) as T;
    githubCache.set(cacheKey, { data, at: Date.now() });
    reachable = true;

    return {
      data: data,
      cached: false,
    };
  } catch (error) {
    const failure = new UpdateCheckError(error);
    failures.set(cacheKey, failure);
    if (reachable) {
      reachable = false;
      const { cause } = error as { cause?: unknown };
      databaseLogger.info(
        `Could not check GitHub for new versions: ${getErrorMessage(cause ?? error)}. This is normal without internet access`,
        { operation: "update_check", endpoint },
      );
    }
    throw failure;
  }
}

/** Drops drafts: a release is a draft until all its files are uploaded. */
export function publishedReleases(releases: GitHubRelease[]): GitHubRelease[] {
  return releases.filter((release) => release && !release.draft);
}

export type UpdateChannel = "stable" | "beta";

interface LatestRelease {
  version: string;
  tagName: string;
  name: string;
  url: string;
  publishedAt: string;
  prerelease: boolean;
  notes: string;
}

function toLatestRelease(release: GitHubRelease): LatestRelease | null {
  const version = normalizeVersion(release.tag_name || release.name || "");
  if (!version) return null;
  return {
    version,
    tagName: release.tag_name,
    name: release.name,
    url: release.html_url,
    publishedAt: release.published_at,
    prerelease: Boolean(release.prerelease) || !!semver.prerelease(version),
    notes: (release.body || "").slice(0, 20_000),
  };
}

/**
 * The newest Termix release on GitHub, cached for 30 minutes. On the beta
 * channel a newer beta wins over the newest stable release.
 */
export async function fetchLatestRelease(
  channel: UpdateChannel = "stable",
): Promise<LatestRelease | null> {
  if (channel === "stable") {
    const release = await fetchGitHubAPI<GitHubRelease>(
      `/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`,
      "latest_release",
    );
    return toLatestRelease(release.data);
  }
  const releases = await fetchGitHubAPI<GitHubRelease[]>(
    `/repos/${REPO_OWNER}/${REPO_NAME}/releases?per_page=30`,
    "latest_releases",
  );
  let newest: LatestRelease | null = null;
  for (const release of publishedReleases(releases.data)) {
    const parsed = toLatestRelease(release);
    if (parsed && (!newest || semver.gt(parsed.version, newest.version))) {
      newest = parsed;
    }
  }
  return newest;
}

type UpdateStatus = "up_to_date" | "beta" | "requires_update";

/** How the running version compares with the newest release on its channel. */
export function updateStatus(
  localVersion: string,
  latestVersion: string | null | undefined,
): UpdateStatus {
  const comparison = latestVersion
    ? compareSemver(localVersion, latestVersion)
    : null;
  if (comparison !== null && comparison < 0) return "requires_update";
  if (isPrereleaseVersion(localVersion) || (comparison ?? 0) > 0) return "beta";
  return "up_to_date";
}
