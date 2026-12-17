import net from "net";
import type { PeerCheck } from "./tunnel-peers.js";

const RFB_BANNER_LENGTH = 12;
const VNC_AUTH_SECURITY_TYPE = 2;
const MACOS_RFB_BANNER = Buffer.from("RFB 003.889\n", "ascii");
const STANDARD_RFB_BANNER = Buffer.from("RFB 003.008\n", "ascii");

interface VncCompatibilityProxy {
  port: number;
  close: () => void;
}

export async function createMacosVncCompatibilityProxy({
  targetHost,
  targetPort,
  bindHost,
  allowPeer,
  onRefused,
}: {
  targetHost: string;
  targetPort: number;
  bindHost: string;
  /** Set when the listener is not on loopback: who may dial it. */
  allowPeer?: PeerCheck | null;
  onRefused?: (socket: net.Socket) => void;
}): Promise<VncCompatibilityProxy> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((client) => {
    if (allowPeer && !allowPeer(client.remoteAddress)) {
      if (onRefused) onRefused(client);
      else client.destroy();
      return;
    }
    const upstream = net.createConnection(targetPort, targetHost);
    sockets.add(client);
    sockets.add(upstream);

    const forget = (socket: net.Socket) => sockets.delete(socket);
    client.once("close", () => forget(client));
    upstream.once("close", () => forget(upstream));
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    client.once("close", () => upstream.destroy());
    upstream.once("close", () => client.destroy());
    client.pipe(upstream);

    let pending = Buffer.alloc(0);
    const forwardMacosSecurityTypes = (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      if (pending.length < 1) return;

      const securityTypeCount = pending[0];
      if (securityTypeCount === 0) {
        upstream.off("data", forwardMacosSecurityTypes);
        client.write(pending);
        upstream.pipe(client);
        return;
      }
      if (pending.length < 1 + securityTypeCount) return;

      upstream.off("data", forwardMacosSecurityTypes);
      const securityTypes = pending.subarray(1, 1 + securityTypeCount);
      if (securityTypes.includes(VNC_AUTH_SECURITY_TYPE)) {
        client.write(Buffer.from([1, VNC_AUTH_SECURITY_TYPE]));
      } else {
        client.write(pending.subarray(0, 1 + securityTypeCount));
      }
      client.write(pending.subarray(1 + securityTypeCount));
      upstream.pipe(client);
    };

    const forwardServerBanner = (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      if (pending.length < RFB_BANNER_LENGTH) return;

      upstream.off("data", forwardServerBanner);
      const banner = pending.subarray(0, RFB_BANNER_LENGTH);
      const remainder = pending.subarray(RFB_BANNER_LENGTH);
      if (banner.equals(MACOS_RFB_BANNER)) {
        client.write(STANDARD_RFB_BANNER);
        pending = Buffer.alloc(0);
        upstream.on("data", forwardMacosSecurityTypes);
        if (remainder.length > 0) forwardMacosSecurityTypes(remainder);
      } else {
        client.write(banner);
        client.write(remainder);
        upstream.pipe(client);
      }
    };
    upstream.on("data", forwardServerBanner);
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    // listen-host-ok: an external guacd in another container dials in
    server.listen(0, bindHost, () => {
      server.off("error", reject);
      resolve((server.address() as net.AddressInfo).port);
    });
  });
  server.unref();

  return {
    port,
    close: () => {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
