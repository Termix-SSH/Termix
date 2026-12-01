import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";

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
  resolveProxyUrl,
} from "../../utils/proxy-agent.js";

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
