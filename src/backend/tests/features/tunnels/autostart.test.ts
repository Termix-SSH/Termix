import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { createTunnelManager } from "../../../features/tunnels/manager.js";
import { startAutoStartTunnels } from "../../../features/tunnels/autostart.js";
import type { SavedTunnelStore } from "../../../features/tunnels/saved-store.js";
import { host, manifest, withHosts } from "./helpers";

class FakeClient extends EventEmitter {
  forwardOut = vi.fn((_a, _b, _c, _d, cb) => cb(undefined, new PassThrough()));
  end = vi.fn();
}

let manager: ReturnType<typeof createTunnelManager> | null = null;

afterEach(() => {
  manager?.dispose();
  manager = null;
});

const tunnel = (autoStart: boolean, sourcePort: number) => ({
  scope: "s2s",
  mode: "local",
  sourcePort,
  endpointHost: "127.0.0.1",
  endpointPort: 9,
  maxRetries: 3,
  retryInterval: 5,
  autoStart,
});

function fakeStore(
  rows: Array<{ hostId: number; userId: string; connections: unknown[] }>,
  fail = false,
) {
  return {
    listAll: async () => {
      if (fail) throw new Error("no database");
      return rows;
    },
  } as unknown as SavedTunnelStore;
}

describe("autostart", () => {
  it("starts only autostart tunnels on enabled hosts, as each host's owner", async () => {
    const mock = createMockCtx({
      sandbox: true,
      pluginId: manifest.id,
      manifest,
      capabilities: manifest.capabilities,
      sshClient: new FakeClient(),
    });
    withHosts(mock, {
      "user-1": [host()],
      "user-2": [host({ id: 8, userId: "user-2", name: "db" })],
    });
    await mock.ctx.settings.setHost(7, "enableTunnel", true);
    await mock.ctx.settings.setHost(8, "enableTunnel", false);
    manager = createTunnelManager(mock.ctx);

    const started = await startAutoStartTunnels(
      mock.ctx,
      manager,
      fakeStore([
        {
          hostId: 7,
          userId: "user-1",
          connections: [tunnel(true, 0), tunnel(false, 0)],
        },
        { hostId: 8, userId: "user-2", connections: [tunnel(true, 0)] },
      ]),
    );

    expect(started).toBe(1);
    expect([...manager.configs.keys()]).toEqual(["7::0::web::0::127.0.0.1::9"]);
    expect(
      manager.configs.get("7::0::web::0::127.0.0.1::9")?.requestingUserId,
    ).toBe("user-1");
  });

  it("does nothing when the saved tunnels cannot be read", async () => {
    const mock = createMockCtx({
      sandbox: true,
      pluginId: manifest.id,
      manifest,
      capabilities: manifest.capabilities,
    });
    manager = createTunnelManager(mock.ctx);
    await expect(
      startAutoStartTunnels(mock.ctx, manager, fakeStore([], true)),
    ).resolves.toBe(0);
  });
});
