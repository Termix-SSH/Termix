import fs from "node:fs";
import net, { type AddressInfo } from "node:net";
import tls from "node:tls";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fingerprint,
  type GatewayQuestion,
} from "../../../../../../features/remote-desktop/engine/worker/rdp/gateway/certificate.js";
import {
  HOST_CAN_ASK,
  HOST_CERTIFICATES,
  HOST_NAME,
} from "../../../../../../features/remote-desktop/engine/worker/rdp/host-certificate.js";
import type { RemoteHost } from "../../../../../../features/remote-desktop/engine/worker/remote.js";
import { Settings } from "../../../../../../features/remote-desktop/engine/worker/settings.js";
import { VncClient } from "../../../../../../features/remote-desktop/engine/worker/vnc/client.js";
import { ByteReader } from "../../../../../../features/remote-desktop/engine/worker/vnc/reader.js";

const fixture = (name: string) =>
  fs.readFileSync(new URL(`../rdp/fixtures/${name}`, import.meta.url));
const cert = fixture("gateway-cert.pem");
const key = fixture("gateway-key.pem");
const { raw: DER } = new (await import("node:crypto")).X509Certificate(cert);
const PRINT = fingerprint(DER);
const NAME = "vnc.example.com";

const VENCRYPT = 19;
const X509_PLAIN = 262;

/** What the server saw of the client. */
interface Seen {
  login: string;
}

let stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
});

/** RFB 3.8 with VeNCrypt X509Plain, or with no security at all. */
async function server(options: { tls: boolean; hangUp?: boolean }) {
  const seen: Seen = { login: "" };
  const listener = net.createServer((socket) => {
    socket.on("error", () => {});
    const talk = async () => {
      const r = new ByteReader();
      const push = (data: Buffer) => r.push(data);
      socket.on("data", push);
      socket.write("RFB 003.008\n");
      await r.bytes(12);
      socket.write(Buffer.from([1, options.tls ? VENCRYPT : 1]));
      await r.u8();
      if (!options.tls) {
        seen.login = "none";
        return;
      }
      socket.write(Buffer.from([0, 2]));
      await r.bytes(2);
      const type = Buffer.alloc(4);
      type.writeUInt32BE(X509_PLAIN);
      socket.write(Buffer.concat([Buffer.from([0, 1]), type]));
      await r.u32();
      socket.off("data", push);
      socket.write(Buffer.from([1]));
      if (options.hangUp) {
        socket.end();
        return;
      }
      const secure = new tls.TLSSocket(socket, { isServer: true, cert, key });
      secure.on("error", () => {});
      secure.on("data", (data: Buffer) => (seen.login += data.toString()));
    };
    talk().catch(() => {});
  });
  await new Promise<void>((done) => listener.listen(0, "127.0.0.1", done));
  stops.push(() => listener.close());
  return { port: (listener.address() as AddressInfo).port, seen };
}

function connect(port: number, settings: Record<string, string>) {
  const host = {
    settings: new Settings({
      hostname: "127.0.0.1",
      port: String(port),
      username: "ann",
      password: "secret",
      [HOST_NAME]: NAME,
      ...settings,
    }),
    display: { cursorDot: vi.fn() },
    log: vi.fn(),
    ask: vi.fn<(question: GatewayQuestion) => void>(),
    fail: vi.fn<(message: string) => void>(),
    closed: vi.fn(),
  };
  const client = new VncClient(host as unknown as RemoteHost);
  client.start();
  stops.push(() => client.stop());
  return host;
}

const trusted = (print: string) => ({
  [HOST_CERTIFICATES]: JSON.stringify({ [NAME]: print }),
});
const canAsk = { [HOST_CAN_ASK]: "true" };
const OLD = "a".repeat(64);

describe("the certificate of a VNC server", () => {
  it("is asked about before the login leaves", async () => {
    const { port, seen } = await server({ tls: true });
    const host = connect(port, { ...canAsk, autoretry: "3" });
    await vi.waitFor(() => expect(host.fail).toHaveBeenCalled());
    expect(host.ask).toHaveBeenCalledOnce();
    expect(host.ask.mock.calls[0][0]).toMatchObject({
      ofHost: true,
      gateway: NAME,
      fingerprint: PRINT,
      changed: false,
    });
    expect(seen.login).toBe("");
  });

  it.each([
    ["it is the one that was trusted", { ...canAsk, ...trusted(PRINT) }],
    ["the client can't ask and none was trusted", {}],
  ])("is taken when %s", async (_when, settings) => {
    const { port, seen } = await server({ tls: true });
    const host = connect(port, settings);
    await vi.waitFor(() => expect(seen.login).toContain("secret"));
    expect(host.ask).not.toHaveBeenCalled();
  });

  it("is refused after a change when the client can't ask", async () => {
    const { port, seen } = await server({ tls: true });
    const host = connect(port, trusted(OLD));
    await vi.waitFor(() => expect(host.fail).toHaveBeenCalled());
    expect(seen.login).toBe("");
  });

  it("is asked about when it is gone, and that can be trusted too", async () => {
    const { port, seen } = await server({ tls: false });
    const host = connect(port, { ...canAsk, ...trusted(OLD) });
    await vi.waitFor(() => expect(host.fail).toHaveBeenCalled());
    const question = host.ask.mock.calls[0][0] as { fingerprint: string };
    expect(question).toMatchObject({ changed: true, gateway: NAME });
    expect(seen.login).toBe("");

    connect(port, { ...canAsk, ...trusted(question.fingerprint) });
    await vi.waitFor(() => expect(seen.login).toBe("none"));
  });

  it("does not wait for a server that hangs up before TLS starts", async () => {
    const { port } = await server({ tls: true, hangUp: true });
    const host = connect(port, {});
    await vi.waitFor(() => expect(host.fail).toHaveBeenCalled());
  });
});
