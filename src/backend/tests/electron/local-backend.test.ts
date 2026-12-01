import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
  isLocalBackendUrl,
  isPluginDownloadUrl,
} = require("../../../../electron/local-backend.cjs");

describe("isLocalBackendUrl", () => {
  it("matches only this app's backend on loopback", () => {
    expect(isLocalBackendUrl("http://127.0.0.1:30001/users/me", 30001)).toBe(
      true,
    );
    expect(isLocalBackendUrl("http://localhost:30001/x", 30001)).toBe(true);
    expect(isLocalBackendUrl("http://127.0.0.1:30002/x", 30001)).toBe(false);
    expect(isLocalBackendUrl("https://termix.example.com/x", 30001)).toBe(
      false,
    );
    expect(
      isLocalBackendUrl("http://127.0.0.1.evil.example:30001/", 30001),
    ).toBe(false);
    expect(isLocalBackendUrl("not a url", 30001)).toBe(false);
  });
});

describe("isPluginDownloadUrl", () => {
  const ok =
    "http://127.0.0.1:30001/plugin-api/file-manager/download?_download=abc";
  it("takes a ticket link to a plugin route on this app's backend", () => {
    expect(isPluginDownloadUrl(ok, 30001)).toBe(true);
  });
  it("refuses anything else", () => {
    expect(isPluginDownloadUrl(ok, 30002)).toBe(false);
    expect(
      isPluginDownloadUrl(
        "http://127.0.0.1:30001/plugin-api/file-manager/download",
        30001,
      ),
    ).toBe(false);
    expect(
      isPluginDownloadUrl(
        "http://127.0.0.1:30001/users/export?_download=abc",
        30001,
      ),
    ).toBe(false);
    expect(
      isPluginDownloadUrl(
        "https://evil.example/plugin-api/x/y?_download=abc",
        30001,
      ),
    ).toBe(false);
    expect(isPluginDownloadUrl(undefined, 30001)).toBe(false);
  });
});
