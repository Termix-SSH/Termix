import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { parseResolvedProxy, validateProxyTargetUrl } =
  require("../../../../electron/proxy-resolver.cjs") as {
    parseResolvedProxy: (pac: unknown) => string | null;
    validateProxyTargetUrl: (url: unknown) => string;
  };

describe("validateProxyTargetUrl", () => {
  it("accepts http and https URLs", () => {
    expect(validateProxyTargetUrl("https://termix.example/sync/v2/info")).toBe(
      "https://termix.example/sync/v2/info",
    );
    expect(validateProxyTargetUrl("http://127.0.0.1:8080/")).toBe(
      "http://127.0.0.1:8080/",
    );
  });

  it("rejects non-http(s) URLs and malformed input", () => {
    for (const bad of [
      "",
      null,
      42,
      "file:///etc/passwd",
      "ftp://example.com",
      "https://example.com/\r\nX-Injected: 1",
      "not a url",
    ]) {
      expect(() => validateProxyTargetUrl(bad)).toThrow("Bad proxy target URL");
    }
  });
});

describe("parseResolvedProxy", () => {
  it("returns null for DIRECT or empty results", () => {
    expect(parseResolvedProxy("DIRECT")).toBeNull();
    expect(parseResolvedProxy("DIRECT; PROXY 127.0.0.1:7897")).toBeNull();
    expect(parseResolvedProxy("")).toBeNull();
    expect(parseResolvedProxy(null)).toBeNull();
  });

  it("parses PROXY, HTTP and HTTPS directives including IPv6", () => {
    expect(parseResolvedProxy("PROXY 127.0.0.1:7897")).toBe(
      "http://127.0.0.1:7897",
    );
    expect(parseResolvedProxy("PROXY 127.0.0.1:7897; DIRECT")).toBe(
      "http://127.0.0.1:7897",
    );
    expect(parseResolvedProxy("HTTP proxy.corp.local:3128")).toBe(
      "http://proxy.corp.local:3128",
    );
    expect(parseResolvedProxy("HTTPS proxy.corp.local:8443")).toBe(
      "https://proxy.corp.local:8443",
    );
    expect(parseResolvedProxy("PROXY [::1]:7897")).toBe("http://[::1]:7897");
  });

  it("keeps SOCKS entries in PAC order (#2020)", () => {
    expect(
      parseResolvedProxy("SOCKS5 127.0.0.1:1080; PROXY 127.0.0.1:7897; DIRECT"),
    ).toBe("socks5://127.0.0.1:1080");
    expect(parseResolvedProxy("SOCKS localhost:8080")).toBe(
      "socks5://localhost:8080",
    );
    expect(parseResolvedProxy("SOCKS4 [::1]:1080")).toBe("socks4://[::1]:1080");
    expect(parseResolvedProxy("QUIC 127.0.0.1:443; DIRECT")).toBeNull();
  });
});
