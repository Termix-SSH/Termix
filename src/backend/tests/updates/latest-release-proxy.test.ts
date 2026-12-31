import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchGitHubAPI } from "../../updates/latest-release.js";

describe("fetchGitHubAPI behind a proxy", () => {
  let proxy: Server;
  let tunnels: string[];

  beforeEach(async () => {
    tunnels = [];
    proxy = createServer();
    // Record the tunnel request and drop it: reaching the proxy is what matters.
    proxy.on("connect", (req, socket) => {
      tunnels.push(req.url ?? "");
      socket.destroy();
    });
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const { port } = proxy.address() as AddressInfo;
    vi.stubEnv("HTTPS_PROXY", `http://127.0.0.1:${port}`);
    vi.stubEnv("NO_PROXY", "");
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await new Promise((resolve) => proxy.close(resolve));
  });

  it("sends the GitHub request through the proxy", async () => {
    const error = await fetchGitHubAPI(
      "/repos/Termix-SSH/Termix/releases/latest",
      "proxy-test",
    ).catch((err: unknown) => err);

    // The proxy refuses the tunnel, so the request fails, but only after it got there
    expect(error).toBeInstanceOf(Error);
    expect(String((error as Error).cause ?? error)).not.toMatch(
      /onRequestStart/,
    );
    expect(tunnels).toEqual(["api.github.com:443"]);
  });
});
