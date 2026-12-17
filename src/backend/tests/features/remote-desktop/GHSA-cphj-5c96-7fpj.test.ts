import net from "node:net";
import { describe, expect, it, vi } from "vitest";
import { openJumpTunnel } from "../../../features/remote-desktop/jump-tunnel.js";
import { createMacosVncCompatibilityProxy } from "../../../features/remote-desktop/macos-vnc-proxy.js";
import { tunnelPeerCheck } from "../../../features/remote-desktop/tunnel-peers.js";
import type { RemoteDesktopLogger } from "../../../features/remote-desktop/log.js";
import type { PluginContext } from "../../../plugins/sdk/backend.js";

const log = { warn: vi.fn() } as unknown as RemoteDesktopLogger;
// guacd lives elsewhere, so a local client is not guacd.
const lookup = async () => [{ address: "172.18.0.5", family: 4 }];

function chain() {
  const forwardOut = vi.fn();
  const ctx = {
    ssh: {
      jumpChain: vi.fn(async () => ({
        client: { forwardOut },
        dispose: vi.fn(async () => undefined),
      })),
    },
  } as unknown as PluginContext;
  return { ctx, forwardOut };
}

async function dial(port: number): Promise<void> {
  const socket = net.connect(port, "127.0.0.1");
  socket.on("error", () => undefined);
  await new Promise((resolve) => socket.once("close", resolve));
}

describe("tunnels opened for an external guacd", () => {
  it("never forward a connection that is not from guacd", async () => {
    const { ctx, forwardOut } = chain();
    const allowPeer = await tunnelPeerCheck("0.0.0.0", "guacd", {}, lookup);
    const tunnel = await openJumpTunnel(ctx, log, {
      jumpHosts: [{ hostId: 7 }],
      targetHost: "10.0.0.5",
      targetPort: 3389,
      bindHost: "127.0.0.1",
      connectId: "x",
      allowPeer,
    });
    await dial(tunnel.port);
    expect(forwardOut).not.toHaveBeenCalled();
    tunnel.close();
  });

  it("forward guacd's own connection, or one from GUACD_TUNNEL_PEERS", async () => {
    const { ctx, forwardOut } = chain();
    const allowPeer = await tunnelPeerCheck(
      "0.0.0.0",
      "guacd",
      { GUACD_TUNNEL_PEERS: "127.0.0.0/8" },
      lookup,
    );
    const tunnel = await openJumpTunnel(ctx, log, {
      jumpHosts: [{ hostId: 7 }],
      targetHost: "10.0.0.5",
      targetPort: 3389,
      bindHost: "127.0.0.1",
      connectId: "y",
      allowPeer,
    });
    const socket = net.connect(tunnel.port, "127.0.0.1");
    await vi.waitFor(() => expect(forwardOut).toHaveBeenCalled());
    socket.destroy();
    tunnel.close();
  });

  it("never dial the target for a stranger on the macOS VNC proxy", async () => {
    let dialed = 0;
    const target = net.createServer(() => dialed++);
    await new Promise<void>((resolve) =>
      target.listen(0, "127.0.0.1", resolve),
    );
    const proxy = await createMacosVncCompatibilityProxy({
      targetHost: "127.0.0.1",
      targetPort: (target.address() as net.AddressInfo).port,
      bindHost: "127.0.0.1",
      allowPeer: await tunnelPeerCheck("0.0.0.0", "guacd", {}, lookup),
    });
    await dial(proxy.port);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(dialed).toBe(0);
    proxy.close();
    target.close();
  });
});
