import { afterEach, describe, expect, it } from "vitest";
import {
  getClientIp,
  getRequestBasePath,
  getRequestBaseUrl,
  getRequestBaseUrlWithForceHTTPS,
  getRequestOrigin,
  getSocketBaseUrl,
  normalizeBasePath,
} from "../../http/request-origin.js";

function request(headers: Record<string, string | string[] | undefined>) {
  return {
    headers,
    socket: {},
  } as Parameters<typeof getRequestBasePath>[0];
}

function requestWithSocket(
  headers: Record<string, string | string[] | undefined>,
  socket: { remoteAddress?: string },
  ip?: string,
) {
  return {
    headers,
    socket,
    ip,
  } as unknown as Parameters<typeof getClientIp>[0];
}

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

describe("normalizeBasePath", () => {
  it("normalizes empty and root paths", () => {
    expect(normalizeBasePath("")).toBe("");
    expect(normalizeBasePath("/")).toBe("");
    expect(normalizeBasePath(" / ")).toBe("");
  });

  it("normalizes configured base paths", () => {
    expect(normalizeBasePath("termix")).toBe("/termix");
    expect(normalizeBasePath("/termix/")).toBe("/termix");
    expect(normalizeBasePath("/termix, /other")).toBe("/termix");
  });

  it("accepts forwarded prefix values that include a URL", () => {
    expect(normalizeBasePath("https://example.com/termix/")).toBe("/termix");
  });
});

describe("getRequestBasePath", () => {
  const previousBasePath = process.env.BASE_PATH;
  const previousViteBasePath = process.env.VITE_BASE_PATH;
  const previousForceHttps = process.env.OIDC_FORCE_HTTPS;

  afterEach(() => {
    restoreEnv("BASE_PATH", previousBasePath);
    restoreEnv("VITE_BASE_PATH", previousViteBasePath);
    restoreEnv("OIDC_FORCE_HTTPS", previousForceHttps);
  });

  it("uses BASE_PATH before forwarded headers", () => {
    process.env.BASE_PATH = "/admin/";
    process.env.VITE_BASE_PATH = "";

    expect(
      getRequestBasePath(request({ "x-forwarded-prefix": "/termix" })),
    ).toBe("/admin");
  });

  it("falls back to VITE_BASE_PATH for deployments that already set it", () => {
    process.env.BASE_PATH = "";
    process.env.VITE_BASE_PATH = "/termix/";

    expect(getRequestBasePath(request({}))).toBe("/termix");
  });

  it("uses X-Forwarded-Prefix when no env base path is set", () => {
    process.env.BASE_PATH = "";
    process.env.VITE_BASE_PATH = "";

    expect(
      getRequestBasePath(request({ "x-forwarded-prefix": "/termix/" })),
    ).toBe("/termix");
  });

  it("builds a public base URL with forwarded origin and prefix", () => {
    process.env.BASE_PATH = "";
    process.env.VITE_BASE_PATH = "";

    expect(
      getRequestBaseUrl(
        request({
          "x-forwarded-proto": "https",
          "x-forwarded-host": "example.com",
          "x-forwarded-prefix": "/termix",
        }),
      ),
    ).toBe("https://example.com/termix");
  });

  it("applies OIDC_FORCE_HTTPS to public base URLs", () => {
    process.env.BASE_PATH = "";
    process.env.VITE_BASE_PATH = "";
    process.env.OIDC_FORCE_HTTPS = "true";

    expect(
      getRequestBaseUrlWithForceHTTPS(
        request({
          "x-forwarded-proto": "http",
          "x-forwarded-host": "example.com",
          "x-forwarded-prefix": "/termix",
        }),
      ),
    ).toBe("https://example.com/termix");
  });
});

describe("getClientIp", () => {
  it("uses Express's proxy-validated req.ip", () => {
    expect(
      getClientIp(
        requestWithSocket(
          { "x-forwarded-for": "203.0.113.7, 10.0.0.1, 10.0.0.2" },
          { remoteAddress: "::ffff:127.0.0.1" },
          "198.51.100.5",
        ),
      ),
    ).toBe("198.51.100.5");
  });

  it("does not trust a raw forwarded header without Express validation", () => {
    expect(
      getClientIp(
        requestWithSocket(
          { "x-forwarded-for": "127.0.0.1" },
          { remoteAddress: "198.51.100.9" },
        ),
      ),
    ).toBe("198.51.100.9");
  });

  it("falls back to req.ip when there is no forwarded header", () => {
    expect(
      getClientIp(
        requestWithSocket(
          {},
          { remoteAddress: "::ffff:127.0.0.1" },
          "198.51.100.5",
        ),
      ),
    ).toBe("198.51.100.5");
  });

  it("falls back to the raw socket peer when nothing else is available", () => {
    expect(
      getClientIp(requestWithSocket({}, { remoteAddress: "198.51.100.9" })),
    ).toBe("198.51.100.9");
  });

  it("returns unknown when no IP information exists at all", () => {
    expect(getClientIp(requestWithSocket({}, {}))).toBe("unknown");
  });
});

describe("getRequestOrigin", () => {
  it("ignores non-numeric forwarded ports", () => {
    expect(
      getRequestOrigin(
        request({
          "x-forwarded-proto": "https",
          "x-forwarded-host": "termix.test.de",
          "x-forwarded-port": "{server_port}",
        }),
      ),
    ).toBe("https://termix.test.de");
  });

  it("drops invalid ports embedded in forwarded hosts", () => {
    expect(
      getRequestOrigin(
        request({
          "x-forwarded-proto": "https",
          "x-forwarded-host": "termix.test.de:{server_port}",
        }),
      ),
    ).toBe("https://termix.test.de");
  });

  it("keeps valid non-default forwarded ports", () => {
    expect(
      getRequestOrigin(
        request({
          "x-forwarded-proto": "https",
          "x-forwarded-host": "termix.test.de",
          "x-forwarded-port": "8443",
        }),
      ),
    ).toBe("https://termix.test.de:8443");
  });

  it("omits default forwarded ports", () => {
    expect(
      getRequestOrigin(
        request({
          "x-forwarded-proto": "https",
          "x-forwarded-host": "termix.test.de",
          "x-forwarded-port": "443",
        }),
      ),
    ).toBe("https://termix.test.de");
  });
});

describe("behind a chain of proxies", () => {
  const page = "https://termix.test:8443";
  // TLS ends at the first proxy; the second names its own protocol and port.
  const chain = {
    host: "termix.test:8443",
    "x-forwarded-proto": "http",
    "x-forwarded-port": "80",
  };

  it("never puts a default port of the other protocol in the address", () => {
    expect(
      getRequestOrigin(
        request({
          host: "termix.test",
          "x-forwarded-proto": "https",
          "x-forwarded-port": "80",
        }),
      ),
    ).toBe("https://termix.test");
  });

  it("takes the address of a socket from the page that opened it", () => {
    expect(getSocketBaseUrl(request({ ...chain, origin: page }))).toBe(page);
    expect(
      getSocketBaseUrl(
        request({
          ...chain,
          host: "termix:8080",
          origin: page,
          "sec-fetch-site": "same-origin",
          "x-forwarded-prefix": "/termix",
        }),
      ),
    ).toBe(`${page}/termix`);
  });

  it("keeps to the proxy headers for a page on another server or an app", () => {
    for (const origin of ["https://other.test", "app://termix", "null", ""]) {
      expect(
        getSocketBaseUrl(
          request({
            host: "termix.test",
            "x-forwarded-proto": "https",
            origin,
          }),
        ),
      ).toBe("https://termix.test");
    }
    expect(getSocketBaseUrl(request({ host: "127.0.0.1:30001" }))).toBe(
      "http://127.0.0.1:30001",
    );
  });
});

describe("normalizeBasePath with long headers", () => {
  it("trims trailing slashes like before", () => {
    expect(normalizeBasePath("/termix///")).toBe("/termix");
    expect(normalizeBasePath("termix/")).toBe("/termix");
  });

  it("stays fast on a long run of slashes", () => {
    const start = performance.now();
    normalizeBasePath(`/a${"/".repeat(200_000)}b`);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
