import { afterEach, describe, expect, it, vi } from "vitest";
import {
  compareSemver,
  fetchGitHubAPI,
  fetchLatestRelease,
  isPrereleaseVersion,
  normalizeVersion,
  publishedReleases,
  UpdateCheckError,
  updateStatus,
} from "../../updates/latest-release.js";
import { databaseLogger } from "../../logging/logger.js";
import { fetchWithProxy } from "../../network/proxy-agent.js";
import type { GitHubRelease } from "../../../types/index.js";

vi.mock("../../network/proxy-agent.js", () => ({ fetchWithProxy: vi.fn() }));

const release = (tag: string, draft = false) =>
  ({
    tag_name: tag,
    name: tag,
    html_url: `https://github.com/Termix-SSH/Termix/releases/tag/${tag}`,
    published_at: "2026-11-12T00:00:00Z",
    prerelease: tag.includes("beta"),
    draft,
    body: "",
    assets: [],
  }) as unknown as GitHubRelease;

describe("publishedReleases", () => {
  it("drops drafts, which are still uploading", () => {
    const list = [release("v26.11.2", true), release("v26.11.1")];
    expect(publishedReleases(list).map((r) => r.tag_name)).toEqual([
      "v26.11.1",
    ]);
  });
});

describe("fetchLatestRelease", () => {
  afterEach(() => {
    vi.mocked(fetchWithProxy).mockReset();
  });

  it("never offers a draft on the beta channel", async () => {
    vi.mocked(fetchWithProxy).mockResolvedValue({
      ok: true,
      json: async () => [
        release("v26.11.3-beta.1", true),
        release("v26.11.2-beta.1"),
        release("v26.11.1"),
      ],
    } as unknown as Response);
    const latest = await fetchLatestRelease("beta");
    expect(latest?.version).toBe("26.11.2-beta.1");
  });
});

describe("without internet", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(fetchWithProxy).mockReset();
  });

  it("logs it once, waits before the next try and works again after", async () => {
    vi.useFakeTimers();
    const info = vi.spyOn(databaseLogger, "info").mockReturnValue();
    const error = vi.spyOn(databaseLogger, "error").mockReturnValue();
    const ask = (key: string) => fetchGitHubAPI("/x", key);
    vi.mocked(fetchWithProxy).mockRejectedValue(
      new TypeError("fetch failed", {
        cause: new Error("getaddrinfo ENOTFOUND api.github.com"),
      }),
    );
    await expect(ask("offline")).rejects.toBeInstanceOf(UpdateCheckError);
    await expect(ask("offline")).rejects.toBeInstanceOf(UpdateCheckError);
    expect(fetchWithProxy).toHaveBeenCalledTimes(1);
    await expect(ask("offline-2")).rejects.toBeInstanceOf(UpdateCheckError);
    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.calls[0][0]).toContain("ENOTFOUND");
    expect(error).not.toHaveBeenCalled();
    const { signal } = vi.mocked(fetchWithProxy).mock.calls[0][1] as {
      signal?: AbortSignal;
    };
    expect(signal).toBeInstanceOf(AbortSignal);

    vi.setSystemTime(Date.now() + 6 * 60_000);
    vi.mocked(fetchWithProxy).mockResolvedValue({
      ok: true,
      json: async () => "back",
    } as unknown as Response);
    expect((await ask("offline")).data).toBe("back");
  });
});

describe("normalizeVersion", () => {
  it("reads tags and short versions and keeps the prerelease part", () => {
    expect(normalizeVersion("v2.8")).toBe("2.8.0");
    expect(normalizeVersion("release-2.9.1-tag")).toBe("2.9.1-tag");
    expect(normalizeVersion("v26.11.0-beta.2")).toBe("26.11.0-beta.2");
    expect(normalizeVersion("nightly")).toBeNull();
  });
});

describe("compareSemver", () => {
  it("orders betas below their stable release and by number", () => {
    expect(compareSemver("26.11.0-beta.1", "26.11.0")).toBe(-1);
    expect(compareSemver("26.11.0-beta.2", "26.11.0-beta.10")).toBe(-1);
    expect(compareSemver("26.11.0-beta.1", "26.10.3")).toBe(1);
    expect(compareSemver("v2.9.0", "2.9")).toBe(0);
    expect(compareSemver("x", "2.9.0")).toBeNull();
  });
});

describe("updateStatus", () => {
  it("calls a newer release on the channel an update", () => {
    expect(updateStatus("26.10.0", "26.10.1")).toBe("requires_update");
    expect(updateStatus("26.11.0-beta.1", "26.11.0-beta.2")).toBe(
      "requires_update",
    );
    expect(updateStatus("26.11.0-beta.2", "26.11.0")).toBe("requires_update");
  });

  it("marks betas and builds ahead of the newest release as beta", () => {
    expect(updateStatus("26.11.0-beta.2", "26.11.0-beta.2")).toBe("beta");
    expect(updateStatus("26.11.0-beta.2", "26.10.0")).toBe("beta");
    expect(updateStatus("26.11.0", "26.10.0")).toBe("beta");
    expect(updateStatus("26.10.0", "26.10.0")).toBe("up_to_date");
    expect(updateStatus("26.10.0", null)).toBe("up_to_date");
  });

  it("knows a prerelease", () => {
    expect(isPrereleaseVersion("26.11.0-beta.1")).toBe(true);
    expect(isPrereleaseVersion("26.11.0")).toBe(false);
  });
});
