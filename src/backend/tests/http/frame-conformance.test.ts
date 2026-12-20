// What the frame CSP must allow for each feature a plugin page needs, and
// nothing past it. The frame side of the list is in
// packages/plugin-kit/tests/plugin-frame/conformance.test.tsx.
import { describe, expect, it } from "vitest";
import { pluginFrameCsp } from "../../http/security-headers.js";

const BASE = "https://termix.example.com";

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp
      .split(";")
      .map((part) => part.trim().split(/\s+/))
      .filter((words) => words[0])
      .map(([name, ...sources]) => [name, sources]),
  );
}

const policy = directives(
  pluginFrameCsp({ baseUrl: BASE, pluginId: "demo", hash: null }),
);
const sources = (name: string) => policy.get(name) ?? [];

describe("plugin frame CSP conformance", () => {
  it("own routes and sockets: fetch and WebSocket reach only the plugin", () => {
    expect(sources("connect-src")).toEqual([
      `${BASE}/plugin-assets/demo/`,
      `${BASE}/plugin-api/demo/`,
      "wss://termix.example.com/plugin-ws/demo/",
      "blob:",
      "data:",
    ]);
  });

  it("downloads: in-memory files can be read back, nothing else is added", () => {
    expect(sources("connect-src")).toContain("blob:");
    expect(sources("connect-src").some((s) => s.includes("*"))).toBe(false);
  });

  it("forms never send anywhere: the shim only fires the event", () => {
    expect(sources("form-action")).toEqual(["'none'"]);
  });

  it("nested frames: only the plugin's own assets and routes", () => {
    expect(sources("frame-src")).toEqual([
      `${BASE}/plugin-assets/demo/`,
      `${BASE}/plugin-api/demo/`,
    ]);
  });

  it("pictures: own assets, data and blob, never another site", () => {
    expect(sources("img-src")).toEqual([
      `${BASE}/plugin-assets/demo/`,
      `${BASE}/plugin-assets/_runtime/`,
      "data:",
      "blob:",
    ]);
  });

  it("embedding: only the server's own page", () => {
    expect(sources("frame-ancestors")).toEqual([BASE]);
  });

  it("scripts: own assets and the shared runtime only", () => {
    expect(sources("script-src")).toEqual([
      `${BASE}/plugin-assets/demo/`,
      `${BASE}/plugin-assets/_runtime/`,
      "'wasm-unsafe-eval'",
    ]);
    expect(sources("default-src")).toEqual(["'none'"]);
  });
});
