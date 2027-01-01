import { authApi, handleApiError } from "@/api/client";
import { createTtlRequestCache } from "@/lib/ttl-request-cache";

export interface ReleaseItem {
  id: number;
  title: string;
  description: string;
  link: string;
  pubDate: string;
  version: string;
  isPrerelease: boolean;
  isDraft: boolean;
  assets: Array<{
    name: string;
    size: number;
    download_count: number;
    download_url: string;
  }>;
}

export interface ReleasesRSSResponse {
  feed: { title: string; description: string; link: string; updated: string };
  items: ReleaseItem[];
  total_count: number;
  cached: boolean;
  cache_age?: number;
}

export interface VersionInfo {
  status?:
    | "up_to_date"
    | "requires_update"
    | "beta"
    | "update_check_disabled"
    | "unknown";
  channel?: "stable" | "beta";
  localVersion?: string;
  remoteVersion?: string;
  latest_release?: {
    tag_name?: string;
    name?: string;
    published_at?: string;
    html_url?: string;
    body?: string;
  };
  cached?: boolean;
  cache_age?: number;
}

/** The release page of a version response, or "" when there is none to link. */
export function releaseUrlFrom(info: VersionInfo | null | undefined): string {
  return info?.latest_release?.html_url ?? "";
}

// The bottom bar and the dashboard both ask right after sign in.
const versionCache = createTtlRequestCache<VersionInfo>(60_000);

/** Without a look at GitHub when this person turned update checks off. */
export function getVersionInfo(): Promise<VersionInfo> {
  return versionCache.get(async () => {
    const off = localStorage.getItem("disableUpdateCheck") === "true";
    try {
      return (
        await authApi.get(off ? "/version?checkRemote=false" : "/version")
      ).data;
    } catch (error) {
      handleApiError(error, "fetch version info");
    }
  });
}

/** Makes the next look ask again, after the update check setting changed. */
export const forgetVersionInfo = () => versionCache.invalidate();

export type UpdateChannel = "stable" | "beta";

export interface UpdateChannelState {
  channel: UpdateChannel;
  /** The admin's choice; a beta build reports beta whatever it is. */
  stored: UpdateChannel;
  runningBeta: boolean;
}

export async function getUpdateChannel(): Promise<UpdateChannelState> {
  const response = await authApi.get("/version/channel");
  return response.data;
}

export async function setUpdateChannel(
  channel: UpdateChannel,
): Promise<UpdateChannelState> {
  const response = await authApi.put("/version/channel", { channel });
  versionCache.invalidate();
  return response.data;
}

export interface ReleaseInfo {
  version: string;
  tagName: string;
  name: string;
  url: string;
  publishedAt: string;
  prerelease: boolean;
  notes: string;
}

export async function getChannelReleases(): Promise<{
  localVersion: string | null;
  stable: ReleaseInfo | null;
  beta: ReleaseInfo | null;
  /** False when the server could not ask GitHub, like without internet. */
  checked?: boolean;
}> {
  const response = await authApi.get("/version/releases");
  return response.data;
}

export async function getDatabaseHealth(): Promise<Record<string, unknown>> {
  try {
    const response = await authApi.get("/health");
    return response.data;
  } catch (error) {
    handleApiError(error, "check database health");
  }
}
