import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openJumpTunnel } from "../../../features/remote-desktop/jump-tunnel.js";
import {
  setRunningTunnelsAccess,
  type TunnelsAccess,
} from "../../../features/tunnels/service.js";
import type { PluginContext } from "../../../plugins/sdk/backend.js";
import type { RemoteDesktopLogger } from "../../../features/remote-desktop/log.js";

const log = { warn: vi.fn() } as unknown as RemoteDesktopLogger;

function chainCtx() {
  const dispose = vi.fn(async () => undefined);
  const jumpChain = vi.fn(async () => ({
    client: { forwardOut: vi.fn() },
    dispose,
  }));
  const ctx = { ssh: { jumpChain } } as unknown as PluginContext;
  return { ctx, jumpChain, dispose };
}

const request = {
  jumpHosts: [{ hostId: 7 }],
  targetHost: "10.0.0.5",
  targetPort: 3389,
  bindHost: "127.0.0.1",
  connectId: "abc",
};

function tunnels(forward: TunnelsAccess["forward"]): TunnelsAccess {
  return {
    forward,
    start: vi.fn(),
    stop: vi.fn(),
    status: vi.fn(),
    list: vi.fn(),
  } as unknown as TunnelsAccess;
}

afterEach(() => setRunningTunnelsAccess(null));

describe("openJumpTunnel", () => {
  it("uses the Tunnels feature for one hop when it runs", async () => {
    const close = vi.fn(async () => undefined);
    const forward = vi.fn(async () => ({
      bindHost: "127.0.0.1",
      bindPort: 41234,
      close,
    }));
    setRunningTunnelsAccess(tunnels(forward));
    const { ctx, jumpChain } = chainCtx();

    const tunnel = await openJumpTunnel(ctx, log, request);

    expect(tunnel.port).toBe(41234);
    expect(forward).toHaveBeenCalledWith(
      7,
      { targetHost: "10.0.0.5", targetPort: 3389, bindHost: "127.0.0.1" },
      { name: "web:7:rd-abc", idleTimeoutMs: 600_000 },
    );
    expect(jumpChain).not.toHaveBeenCalled();
    tunnel.close();
    expect(close).toHaveBeenCalled();
  });

  it("serves an external guacd from its own listener with a peer check", async () => {
    const forward = vi.fn();
    setRunningTunnelsAccess(tunnels(forward));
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
      ...request,
      allowPeer: () => false,
    });
    expect(forward).not.toHaveBeenCalled();
    const socket = net.connect(tunnel.port, "127.0.0.1");
    socket.on("error", () => undefined);
    await new Promise((resolve) => socket.once("close", resolve));
    expect(forwardOut).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining("GUACD_TUNNEL_PEERS"),
      expect.objectContaining({ operation: "guac_tunnel_peer_refused" }),
    );
    tunnel.close();
  });

  it("falls back to a jump chain when Tunnels is not running", async () => {
    const { ctx, jumpChain, dispose } = chainCtx();
    const tunnel = await openJumpTunnel(ctx, log, request);
    expect(jumpChain).toHaveBeenCalledWith(request.jumpHosts);
    expect(tunnel.port).toBeGreaterThan(0);
    tunnel.close();
    expect(dispose).toHaveBeenCalled();
  });

  it("falls back to a jump chain when the forward is refused", async () => {
    setRunningTunnelsAccess(
      tunnels(vi.fn(async () => Promise.reject(new Error("No access")))),
    );
    const { ctx, jumpChain } = chainCtx();
    const tunnel = await openJumpTunnel(ctx, log, request);
    expect(jumpChain).toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalled();
    tunnel.close();
  });

  it("uses a jump chain for two hops even when Tunnels runs", async () => {
    const forward = vi.fn();
    setRunningTunnelsAccess(tunnels(forward));
    const { ctx, jumpChain } = chainCtx();
    const tunnel = await openJumpTunnel(ctx, log, {
      ...request,
      jumpHosts: [{ hostId: 7 }, { hostId: 8 }],
    });
    expect(forward).not.toHaveBeenCalled();
    expect(jumpChain).toHaveBeenCalled();
    tunnel.close();
  });
});
