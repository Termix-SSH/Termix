import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RdpClient } from "../../../../../../features/remote-desktop/engine/worker/rdp/client.js";
import {
  HOST_CAN_ASK,
  HOST_CERTIFICATES,
  HOST_NAME,
} from "../../../../../../features/remote-desktop/engine/worker/rdp/host-certificate.js";
import { Settings } from "../../../../../../features/remote-desktop/engine/worker/settings.js";

const dir = new URL("./fixtures/", import.meta.url);
const read = (name: string) => fs.readFileSync(new URL(name, dir));
const fingerprintOf = (pem: Buffer) =>
  crypto
    .createHash("sha256")
    .update(new crypto.X509Certificate(pem).raw)
    .digest("hex");

const cert = read("gateway-cert.pem");
const found = fingerprintOf(cert);

/** Real TLS on both sides; what the session was told, or that it went on. */
describe("the RDP host's certificate", () => {
  let server: tls.Server;
  let raw: net.Socket;

  beforeEach(async () => {
    server = tls.createServer(
      { key: read("gateway-key.pem"), cert, minVersion: "TLSv1" },
      (socket) => socket.on("error", () => {}),
    );
    server.on("tlsClientError", () => {});
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
  });
  afterEach(() => {
    raw.destroy();
    server.close();
  });

  async function connect(settings: Record<string, string>) {
    const { port } = server.address() as net.AddressInfo;
    raw = net.connect(port, "127.0.0.1");
    raw.on("error", () => {});
    await new Promise((resolve) => raw.once("connect", resolve));
    return new Promise<{ asked?: Record<string, unknown>; failed?: string }>(
      (resolve) => {
        const ask = vi.fn();
        const c = new RdpClient({
          settings: new Settings({ hostname: "127.0.0.1", ...settings }),
          log: vi.fn(),
          ask,
          fail: (failed: string) =>
            resolve({ asked: ask.mock.calls[0]?.[0], failed }),
        } as never);
        Object.assign(c as unknown as Record<string, unknown>, {
          raw,
          socket: raw,
          rdp: { tls_done: () => resolve({}), take_events: () => [] },
        });
        (c as unknown as { upgradeTls(): void }).upgradeTls();
      },
    );
  }

  it("is asked about under the host's own name when nobody vouches for it", async () => {
    const { asked, failed } = await connect({
      [HOST_CAN_ASK]: "true",
      [HOST_NAME]: "dc-1.corp.test",
    });
    expect(asked).toMatchObject({
      kind: "certificate",
      ofHost: true,
      gateway: "dc-1.corp.test",
      fingerprint: found,
      changed: false,
    });
    expect(failed).toBeTruthy();
  });

  it("connects once it is trusted, also for a page that can't ask", async () => {
    const trusted = {
      [HOST_NAME]: "DC-1.corp.test",
      [HOST_CERTIFICATES]: JSON.stringify({ "dc-1.corp.test": found }),
    };
    expect(await connect(trusted)).toEqual({});
  });

  it("asks again when it is another one than before", async () => {
    const { asked } = await connect({
      [HOST_CAN_ASK]: "true",
      [HOST_CERTIFICATES]: JSON.stringify({ "127.0.0.1": "a".repeat(64) }),
    });
    expect(asked).toMatchObject({ changed: true, fingerprint: found });
  });

  it("is refused, with no question, for a page that can't ask", async () => {
    const { asked, failed } = await connect({});
    expect(asked).toBeUndefined();
    expect(failed).toMatch(/certificate was refused/);
    expect(failed).not.toContain("--use-system-ca");
  });

  it("is not looked at with Ignore certificate on", async () => {
    expect(await connect({ "ignore-cert": "true" })).toEqual({});
  });
});
