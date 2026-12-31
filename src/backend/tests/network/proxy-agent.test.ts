import { createServer } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ipcMock = vi.hoisted(() => ({
  available: false,
  request: vi.fn(),
}));

vi.mock("../../utils/electron-ipc-bridge.js", () => ({
  isElectronIpcAvailable: () => ipcMock.available,
  requestFromElectronMain: (...args: unknown[]) => ipcMock.request(...args),
}));

import {
  clearResolvedProxyCache,
  fetchWithProxy,
  getEnvProxyUrl,
  resolveProxyUrl,
} from "../../network/proxy-agent.js";

describe("fetchWithProxy", () => {
  const savedProxies = {
    HTTP_PROXY: process.env.HTTP_PROXY,
    HTTPS_PROXY: process.env.HTTPS_PROXY,
    http_proxy: process.env.http_proxy,
    https_proxy: process.env.https_proxy,
    NO_PROXY: process.env.NO_PROXY,
    no_proxy: process.env.no_proxy,
  };

  afterEach(() => {
    ipcMock.available = false;
    ipcMock.request.mockReset();
    clearResolvedProxyCache();
    for (const [name, value] of Object.entries(savedProxies)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("uses a dispatcher compatible with the selected fetch implementation", async () => {
    delete process.env.HTTP_PROXY;
    delete process.env.HTTPS_PROXY;
    delete process.env.http_proxy;
    delete process.env.https_proxy;
    const server = createServer((_request, response) => response.end("ok"));
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );

    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("No port");
      const response = await fetchWithProxy(`http://127.0.0.1:${address.port}`);
      expect(await response.text()).toBe("ok");
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it("falls back to Electron system proxy via IPC and caches per origin", async () => {
    delete process.env.HTTP_PROXY;
    delete process.env.HTTPS_PROXY;
    delete process.env.http_proxy;
    delete process.env.https_proxy;
    ipcMock.available = true;
    ipcMock.request.mockResolvedValue("http://127.0.0.1:7897");

    expect(await resolveProxyUrl("https://termix.example/sync/v2/info")).toBe(
      "http://127.0.0.1:7897",
    );
    expect(await resolveProxyUrl("https://termix.example/sync/v2/link")).toBe(
      "http://127.0.0.1:7897",
    );
    expect(ipcMock.request).toHaveBeenCalledTimes(1);
    expect(ipcMock.request).toHaveBeenCalledWith("resolve-proxy", {
      url: "https://termix.example/sync/v2/info",
    });
  });

  it("prefers explicit environment proxy over Electron IPC", async () => {
    delete process.env.https_proxy;
    process.env.HTTPS_PROXY = "http://127.0.0.1:8888";
    ipcMock.available = true;

    expect(await resolveProxyUrl("https://termix.example/sync/v2/info")).toBe(
      "http://127.0.0.1:8888",
    );
    expect(ipcMock.request).not.toHaveBeenCalled();
  });

  it("falls back to direct when Electron IPC rejects", async () => {
    delete process.env.HTTP_PROXY;
    delete process.env.HTTPS_PROXY;
    delete process.env.http_proxy;
    delete process.env.https_proxy;
    ipcMock.available = true;
    ipcMock.request.mockRejectedValue(new Error("timed out"));

    expect(
      await resolveProxyUrl("https://termix.example/sync/v2/info"),
    ).toBeNull();
  });
});

describe("getEnvProxyUrl NO_PROXY", () => {
  const proxy = "http://127.0.0.1:8888";

  beforeEach(() => {
    vi.stubEnv("https_proxy", proxy);
    vi.stubEnv("no_proxy", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["*", "https://termix.example/"],
    ["termix.example:8443", "https://termix.example:8443/"],
    ["termix.example:443", "https://termix.example/"],
    ["termix.example:80", "http://termix.example/"],
    [".termix.example:8443", "https://sync.termix.example:8443/"],
    ["::1", "http://[::1]:8080/"],
    ["[::1]", "http://[::1]:8080/"],
    ["[::1]:8080", "http://[::1]:8080/"],
  ])("bypasses the proxy for %s and %s", (noProxy, url) => {
    vi.stubEnv("no_proxy", noProxy);

    expect(getEnvProxyUrl(url)).toBeNull();
  });

  it.each([
    ["termix.example:8443", "https://termix.example/"],
    ["[::1]:8080", "http://[::1]:9090/"],
    ["other.example", "https://termix.example/"],
  ])("keeps the proxy for %s and %s", (noProxy, url) => {
    vi.stubEnv("no_proxy", noProxy);

    expect(getEnvProxyUrl(url)).toBe(proxy);
  });
});
