import net, { type AddressInfo } from "node:net";
import tls from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import {
  hasAnonymousTls,
  startAnonymousTls,
} from "../../../../../features/remote-desktop/engine/worker/node-tls.js";

let server: net.Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

/** Echoes what comes in over anonymous TLS, or plain text for a broken one. */
async function connected(secure = true): Promise<net.Socket> {
  const made = net.createServer((socket) => {
    socket.on("error", () => {});
    if (!secure) {
      socket.write("RFB 003.008\n");
      return;
    }
    const inside = new tls.TLSSocket(socket, {
      isServer: true,
      ciphers: "ADH:@SECLEVEL=0",
      maxVersion: "TLSv1.2",
      dhparam: "auto",
    } as tls.TLSSocketOptions);
    inside.on("error", () => {});
    inside.pipe(inside);
  });
  server = made;
  await new Promise<void>((done) => made.listen(0, "127.0.0.1", done));
  const raw = net.connect((made.address() as AddressInfo).port, "127.0.0.1");
  raw.on("error", () => {});
  await new Promise((done) => raw.once("connect", done));
  return raw;
}

const gone = (raw: net.Socket) =>
  new Promise<void>((done) =>
    raw.destroyed ? done() : raw.once("close", () => done()),
  );

describe("anonymous TLS", () => {
  it("knows OpenSSL from Electron's BoringSSL", () => {
    expect(hasAnonymousTls(true)).toBe(false);
  });

  it("needs no other Node on a server", async () => {
    const raw = await connected();
    const secure = startAnonymousTls(raw, "")!;
    expect(secure).toBeInstanceOf(tls.TLSSocket);
    secure.write("hello");
    const back = await new Promise<Buffer>((done, fail) => {
      secure.once("data", done);
      secure.once("error", fail);
    });
    expect(back.toString()).toBe("hello");
    secure.destroy();
  });

  it("goes through another Node, both ways and much of it", async () => {
    const raw = await connected();
    const plain = startAnonymousTls(raw, process.execPath, false)!;
    expect(plain).not.toBeInstanceOf(tls.TLSSocket);
    const sent = Buffer.alloc(3_000_000, "termix ");
    const back: Buffer[] = [];
    let size = 0;
    const all = new Promise<void>((done, fail) => {
      plain.on("error", fail);
      plain.on("data", (chunk: Buffer) => {
        back.push(chunk);
        size += chunk.length;
        if (size >= sent.length) done();
      });
    });
    plain.write(sent);
    await all;
    expect(Buffer.concat(back).equals(sent)).toBe(true);
    plain.destroy();
    await gone(raw);
  }, 20_000);

  it("says why it failed when the server doesn't speak TLS", async () => {
    const raw = await connected(false);
    const plain = startAnonymousTls(raw, process.execPath, false)!;
    const error = await new Promise<Error>((done) => plain.once("error", done));
    expect(error.message).toMatch(/ssl|tls/i);
    await gone(raw);
  }, 20_000);

  it("gives nothing without a Node that can do it", async () => {
    const raw = await connected();
    expect(startAnonymousTls(raw, "", false)).toBeNull();
    raw.destroy();
  });
});
