import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/main-axios", () => ({
  getBackendUrl: (path: string) => `http://termix.test${path}`,
}));

vi.mock("@/plugin-host/frames/frame-connection", () => ({
  frameUrl: (id: string) =>
    `http://termix.test/plugin-assets/${id}/_frame/frame.html#`,
}));

vi.mock("@/plugin-host/plugin-store", () => ({
  getPluginStoreState: () => ({
    loaded: true,
    settled: true,
    records: new Map([
      [
        "ai",
        {
          summary: {
            id: "ai",
            enabled: true,
            frontend: true,
            assetVersion: "abc",
            frontendIsolation: "frame",
          },
          frontend: "failed",
        },
      ],
      [
        "classic-layout",
        {
          summary: {
            id: "classic-layout",
            enabled: true,
            frontend: true,
            builtIn: true,
          },
          frontend: "active",
        },
      ],
      [
        "off",
        {
          summary: { id: "off", enabled: false, frontend: true },
          frontend: "none",
        },
      ],
    ]),
  }),
}));

const { frameAncestorsOf, runProbes } = await import("@/diagnostics/probes");

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("runProbes", () => {
  it("probes the plugins list under the bypassed plugin API prefix", async () => {
    const seen: string[] = [];
    globalThis.fetch = vi.fn(async (url: string) => {
      seen.push(url);
      return new Response("{}", {
        status: 200,
        headers: {
          "content-type": url.endsWith(".js?v=abc")
            ? "text/javascript"
            : "application/json",
        },
      });
    }) as unknown as typeof fetch;

    await runProbes();

    expect(seen).toContain("http://termix.test/plugin-api/core/plugins/public");
  });

  it("spots a login page served to cookie-less requests", async () => {
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.credentials === "omit" && url.includes("/plugin-assets/")) {
        return new Response("<html>login</html>", {
          status: 200,
          headers: { "content-type": "text/html", server: "authelia" },
        });
      }
      return new Response("{}", {
        status: 200,
        headers: {
          "content-type": url.endsWith(".js?v=abc")
            ? "text/javascript"
            : "application/json",
        },
      });
    }) as unknown as typeof fetch;

    const results = await runProbes();
    const names = results.map((r) => r.name);
    expect(names).toEqual([
      "version",
      "diagnostics request",
      "plugins list",
      "ai bundle",
      "ai frame page",
      "ai bundle from frame",
    ]);
    const fromFrame = results.find((r) => r.name === "ai bundle from frame")!;
    expect(fromFrame).toMatchObject({
      gotHtml: true,
      ok: false,
      cookies: false,
      server: "authelia",
    });
    expect(results.find((r) => r.name === "ai bundle")!.ok).toBe(true);
    expect(results.find((r) => r.name === "ai bundle")!.url).toContain("v=...");
  });

  it("loads a page bundle the way the page imports it (#2020)", async () => {
    const seen: Array<[string, RequestCredentials | undefined]> = [];
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      seen.push([url, init?.credentials]);
      // What a server answers a cross-origin page asking for cookies with *.
      if (init?.credentials === "include" && url.includes("/plugin-assets/")) {
        throw new TypeError("Failed to fetch");
      }
      return new Response("", {
        status: 200,
        headers: { "content-type": "text/javascript" },
      });
    }) as unknown as typeof fetch;

    const results = await runProbes();
    expect(results.find((r) => r.name === "ai bundle")!.ok).toBe(true);
    expect(
      seen
        .filter(([url]) => url.includes("frontend.js"))
        .map(([, credentials]) => credentials),
    ).toEqual(["same-origin", "omit"]);
  });

  it("reports a failed request", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    const [first] = await runProbes();
    expect(first).toMatchObject({
      ok: false,
      status: null,
      error: "Failed to fetch",
    });
  });
});

describe("frameAncestorsOf", () => {
  it("reads the pages a frame's policy lets embed it", () => {
    expect(
      frameAncestorsOf(
        "default-src 'none'; frame-ancestors http://termix.lan app://termix; object-src 'none'",
      ),
    ).toEqual(["http://termix.lan", "app://termix"]);
    expect(frameAncestorsOf("default-src 'none'")).toBeUndefined();
    expect(frameAncestorsOf(null)).toBeUndefined();
  });
});
