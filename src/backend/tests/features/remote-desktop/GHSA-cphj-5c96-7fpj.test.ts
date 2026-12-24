import net from "node:net";
import os from "node:os";
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import {
  listenForDisplay,
  openJumpTunnel,
} from "../../../features/remote-desktop/jump-tunnel.js";
import { type FeatureLogger } from "../../../features/shared/logger.js";
import type { PluginContext } from "../../../plugins/sdk/backend.js";

const log = { warn: vi.fn() } as unknown as FeatureLogger;
let listen: MockInstance;
beforeEach(() => {
  listen = vi.spyOn(net.Server.prototype, "listen");
});

/** Every address of this machine another one could dial. */
const outside = Object.values(os.networkInterfaces())
  .flat()
  .filter((entry) => entry && !entry.internal && entry.family === "IPv4")
  .map((entry) => entry!.address);

const answers = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = net.connect(port, host);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });

describe("ports remote desktop opens", () => {
  it("answer on loopback only for a jump host", async () => {
    const forwardOut = vi.fn();
    const ctx = {
      ssh: {
        jumpChain: vi.fn(async () => ({
          client: { forwardOut },
          dispose: vi.fn(async () => undefined),
        })),
      },
    } as unknown as PluginContext;
    const tunnel = await openJumpTunnel(ctx, log, {
      jumpHosts: [{ hostId: 7 }],
      targetHost: "10.0.0.5",
      targetPort: 3389,
      connectId: "x",
    });
    expect(listen.mock.calls[0].slice(0, 2)).toEqual([0, "127.0.0.1"]);
    for (const address of outside) {
      expect(await answers(address, tunnel.port), address).toBe(false);
    }
    expect(forwardOut).not.toHaveBeenCalled();
    const socket = net.connect(tunnel.port, "127.0.0.1");
    await vi.waitFor(() => expect(forwardOut).toHaveBeenCalled());
    socket.destroy();
    tunnel.close();
  });

  it("answer on loopback only for a console", async () => {
    const dial = vi.fn(async () => {
      throw new Error("not asked for");
    });
    const tunnel = await listenForDisplay({ dial, dispose: vi.fn() });
    expect(listen.mock.calls[0].slice(0, 2)).toEqual([0, "127.0.0.1"]);
    for (const address of outside) {
      expect(await answers(address, tunnel.port), address).toBe(false);
    }
    expect(dial).not.toHaveBeenCalled();
    tunnel.close();
  });
});
