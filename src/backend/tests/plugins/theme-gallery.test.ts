import { beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";

const net = vi.hoisted(() => ({
  following: vi.fn<(url: string) => Promise<Response>>(),
  outbound: vi.fn<(url: string) => Promise<Response>>(),
}));

vi.mock("../../logging/logger.js", () => ({
  pluginLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("../../plugins/registry-index.js", () => ({
  fetchFollowing: net.following,
  readLimited: async (response: Response, limit: number) => {
    const body = Buffer.from(await response.arrayBuffer());
    if (body.length > limit) throw new Error("download is larger than allowed");
    return body;
  },
}));
vi.mock("../../network/safe-outbound-fetch.js", () => ({
  safeOutboundFetch: net.outbound,
}));

const {
  getCommunityTheme,
  importThemeFromUrl,
  listCommunityThemes,
  resetThemeGallery,
} = await import("../../plugins/theme-gallery.js");

const theme = JSON.stringify({
  format: 1,
  name: "Evergreen",
  author: "Termix",
  base: "dark",
  tokens: { content: "#101010", nope: "url(x)", accent: "expression(1)" },
});
const sha = (text: string) =>
  crypto.createHash("sha256").update(text).digest("hex");
const entry = {
  id: "evergreen",
  name: "Evergreen",
  author: "Termix",
  base: "dark",
  preview: {
    background: "#101010",
    panel: "#111111",
    text: "#eeeeee",
    accent: "#00ff00",
  },
  sha256: sha(theme),
};

function registry(index: unknown, file = theme) {
  net.following.mockImplementation(async (url) =>
    url.endsWith("index.json")
      ? new Response(typeof index === "string" ? index : JSON.stringify(index))
      : new Response(file),
  );
}

beforeEach(() => {
  resetThemeGallery();
  net.following.mockReset();
  net.outbound.mockReset();
  delete process.env.TERMIX_THEMES_REGISTRY_URL;
  vi.useRealTimers();
});

describe("community themes", () => {
  it("lists the good entries and reads the index once", async () => {
    registry({
      themes: [
        entry,
        { ...entry, id: "../x" },
        { ...entry, id: "bad-color", preview: { background: "red;" } },
        null,
      ],
    });
    expect((await listCommunityThemes()).map((t) => t.id)).toEqual([
      "evergreen",
    ]);
    await listCommunityThemes();
    expect(net.following).toHaveBeenCalledTimes(1);
  });

  it("reads another index when one is set, with files next to it", async () => {
    process.env.TERMIX_THEMES_REGISTRY_URL = "https://mine.test/t/index.json";
    registry({ themes: [entry] });
    await getCommunityTheme("evergreen");
    expect(net.following.mock.calls.map((call) => call[0])).toEqual([
      "https://mine.test/t/index.json",
      "https://mine.test/t/evergreen.json",
    ]);
  });

  it("fails on a bad index or an unreachable registry", async () => {
    registry("{");
    await expect(listCommunityThemes()).rejects.toThrow();
    registry({ plugins: [] });
    await expect(listCommunityThemes()).rejects.toThrow("no themes list");
    registry("x".repeat(300 * 1024));
    await expect(listCommunityThemes()).rejects.toThrow("larger");
    net.following.mockRejectedValue(new Error("offline"));
    await expect(listCommunityThemes()).rejects.toThrow("offline");
  });

  it("keeps serving the last list while the registry is down", async () => {
    registry({ themes: [entry] });
    await listCommunityThemes();
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000 });
    net.following.mockRejectedValue(new Error("offline"));
    expect(await listCommunityThemes()).toHaveLength(1);
  });

  it("cleans a theme file like any import", async () => {
    registry({ themes: [entry] });
    expect((await getCommunityTheme("evergreen"))?.tokens).toEqual({
      content: "#101010",
    });
    expect(await getCommunityTheme("other")).toBeNull();
    await getCommunityTheme("evergreen");
    expect(net.following).toHaveBeenCalledTimes(2);
  });

  it("refuses a file that does not match the index, is huge or is no theme", async () => {
    registry({ themes: [entry] }, `${theme} `);
    await expect(getCommunityTheme("evergreen")).rejects.toThrow("match");

    const huge = "x".repeat(33 * 1024);
    registry({ themes: [{ ...entry, sha256: sha(huge) }] }, huge);
    resetThemeGallery();
    await expect(getCommunityTheme("evergreen")).rejects.toThrow("larger");

    registry({ themes: [{ ...entry, sha256: sha("[]") }] }, "[]");
    resetThemeGallery();
    await expect(getCommunityTheme("evergreen")).rejects.toThrow("not-object");
  });
});

describe("importing from a URL", () => {
  const url = "https://example.com/theme.json";

  it("returns the cleaned theme, following redirects", async () => {
    net.outbound
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: "/b.json" } }),
      )
      .mockResolvedValueOnce(new Response(theme));
    const result = await importThemeFromUrl(` ${url} `);
    expect(result).toMatchObject({
      ok: true,
      theme: { name: "Evergreen", tokens: { content: "#101010" } },
    });
    expect(net.outbound.mock.calls[1][0]).toBe("https://example.com/b.json");
  });

  it("checks the size and the kind of file", async () => {
    net.outbound.mockResolvedValueOnce(new Response("x".repeat(33 * 1024)));
    expect(await importThemeFromUrl(url)).toEqual({
      ok: false,
      error: "too-big",
    });
    net.outbound.mockResolvedValueOnce(new Response("<html>"));
    expect(await importThemeFromUrl(url)).toEqual({
      ok: false,
      error: "not-json",
    });
  });

  it("refuses other schemes and logins, also after a redirect", async () => {
    for (const bad of ["nope", "file:///etc/passwd", "https://a:b@x.test/"]) {
      expect(await importThemeFromUrl(bad)).toEqual({
        ok: false,
        error: "bad-url",
      });
    }
    expect(net.outbound).not.toHaveBeenCalled();
    net.outbound.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "ftp://x.test/a" },
      }),
    );
    expect(await importThemeFromUrl(url)).toEqual({
      ok: false,
      error: "bad-url",
    });
  });

  it("says the same thing for refused, missing and endless addresses", async () => {
    const failed = { ok: false, error: "fetch-failed" };
    net.outbound.mockRejectedValueOnce(new Error("Private destinations"));
    expect(await importThemeFromUrl(url)).toEqual(failed);
    net.outbound.mockResolvedValueOnce(new Response("x", { status: 404 }));
    expect(await importThemeFromUrl(url)).toEqual(failed);
    net.outbound.mockImplementation(
      async () =>
        new Response(null, { status: 302, headers: { location: "/again" } }),
    );
    expect(await importThemeFromUrl(url)).toEqual(failed);
  });
});
