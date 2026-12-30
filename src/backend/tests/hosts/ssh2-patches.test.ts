import Module, { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import {
  createDecipheriv,
  createHmac,
  generateKeyPairSync,
  randomBytes,
} from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
const require = createRequire(import.meta.url);
const ssh2 = require("ssh2");
const { PATCHES, patchCryptoSource } =
  require("../../../../scripts/patch-ssh2.cjs") as {
    PATCHES: Record<string, (source: string) => string>;
    patchCryptoSource: (source: string) => string;
  };

describe.each(Object.entries(PATCHES))("the %s patch", (id, patch) => {
  it("is in the installed copy", () => {
    const source = readFileSync(require.resolve(id), "utf8");
    expect(patch(source)).toBe(source);
  });

  it("throws when ssh2 changes", () => {
    expect(() => patch("changed")).toThrow("review");
  });
});

const cryptoPath = require.resolve("ssh2/lib/protocol/crypto.js");
const installed = readFileSync(cryptoPath, "utf8");

const SK_ED = "sk-ssh-ed25519@openssh.com";

function str(value: Buffer | string): Buffer {
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(buf.length);
  return Buffer.concat([len, buf]);
}

function skPublicBlob(): Buffer {
  const { publicKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  return Buffer.concat([str(SK_ED), str(raw), str("ssh:")]);
}

type CryptoModule = {
  CIPHER_INFO: Record<string, { keyLen: number; ivLen: number }>;
  MAC_INFO: Record<string, { len: number; actualLen: number }>;
  createDecipher: (config: unknown) => {
    decrypt(data: Buffer, start: number, length: number): void;
  };
  createCipher: (config: unknown) => {
    allocPacket(len: number): Buffer;
    encrypt(packet: Buffer): void;
  };
};

// Loads ssh2's crypto module from a given source, beside the real file.
function loadCrypto(source: string): CryptoModule {
  const mod = new Module(cryptoPath) as Module & {
    _compile(code: string, filename: string): void;
    paths: string[];
  };
  mod.filename = cryptoPath;
  mod.paths = (
    Module as unknown as { _nodeModulePaths(dir: string): string[] }
  )._nodeModulePaths(path.dirname(cryptoPath));
  mod._compile(source, cryptoPath);
  return mod.exports as CryptoModule;
}

function writesFor(source: string, cipher: string, macName: string | null) {
  const lib = loadCrypto(source);
  const cipherInfo = lib.CIPHER_INFO[cipher];
  const macInfo = macName ? lib.MAC_INFO[macName] : { len: 0, actualLen: 0 };
  const key = randomBytes(cipherInfo.keyLen);
  const iv = randomBytes(cipherInfo.ivLen);
  const macKey = randomBytes(macInfo.len);
  const writes: Buffer[] = [];
  const enc = lib.createCipher({
    outbound: {
      onWrite: (chunk: Uint8Array) => writes.push(Buffer.from(chunk)),
      cipherInfo,
      cipherKey: key,
      cipherIV: Buffer.from(iv), // GCM counts up in place
      seqno: 3,
      macInfo,
      macKey,
      forceNative: true,
    },
  });
  const payload = Buffer.from("\x32userauth request payload");
  const packet = enc.allocPacket(payload.length);
  packet.set(payload, 5);
  const plain = Buffer.from(packet);
  enc.encrypt(packet);
  return { writes, plain, key, iv, macKey, macInfo };
}

describe("ssh2 one write patch", () => {
  it("sends a CBC packet and its HMAC in one write", () => {
    const patched = patchCryptoSource(installed);
    const { writes, plain, key, iv, macKey, macInfo } = writesFor(
      patched,
      "aes128-cbc",
      "hmac-sha1",
    );
    const wire = writes[0];
    expect(wire.length).toBe(plain.length + macInfo.actualLen);

    const decipher = createDecipheriv("aes-128-cbc", key, iv);
    decipher.setAutoPadding(false);
    const decrypted = Buffer.concat([
      decipher.update(wire.subarray(0, plain.length)),
      decipher.final(),
    ]);
    expect(decrypted.equals(plain)).toBe(true);
    const seq = Buffer.alloc(4);
    seq.writeUInt32BE(3);
    const mac = createHmac("sha1", macKey).update(seq).update(plain).digest();
    expect(wire.subarray(plain.length).equals(mac)).toBe(true);
  });

  it("sends an ETM packet in one write", () => {
    const patched = patchCryptoSource(installed);
    const { writes, plain } = writesFor(
      patched,
      "aes128-ctr",
      "hmac-sha2-256-etm@openssh.com",
    );
    expect(writes[0].subarray(0, 4).equals(plain.subarray(0, 4))).toBe(true);
    expect(writes[0].length).toBe(plain.length + 32);
  });

  it.each(["aes128-gcm@openssh.com", "chacha20-poly1305@openssh.com"])(
    "sends a %s packet in one write that decrypts again",
    (cipher) => {
      const { writes, plain, key, iv } = writesFor(installed, cipher, null);
      expect(writes[0].length).toBe(plain.length + 16);

      const received: Buffer[] = [];
      const decipher = loadCrypto(installed).createDecipher({
        inbound: {
          onPayload: (payload: Uint8Array) => {
            received.push(Buffer.from(payload));
          },
          decipherInfo: loadCrypto(installed).CIPHER_INFO[cipher],
          decipherKey: key,
          decipherIV: iv,
          seqno: 3,
          forceNative: true,
        },
      });
      decipher.decrypt(writes[0], 0, writes[0].length);
      const payloadLength = plain.length - 5 - plain[4];
      expect(received).toHaveLength(1);
      expect(received[0].equals(plain.subarray(5, 5 + payloadLength))).toBe(
        true,
      );
    },
  );
});

describe("ssh2 agent patch", () => {
  it("answers a request that follows one ssh2 does not know", async () => {
    const agent = new ssh2.AgentProtocol(false);
    const identities = new Promise<unknown>((resolve) =>
      agent.once("identities", resolve),
    );
    // SSH_AGENTC_EXTENSION with a payload, then a request for the identities.
    const extension = Buffer.concat([Buffer.from([27]), str("session-bind")]);
    agent.write(Buffer.concat([str(extension), str(Buffer.from([11]))]));
    expect(await identities).toBeDefined();
  });
});

describe("ssh2 group1 patch", () => {
  it("connects when the crypto has no modp2 group, as in the desktop app", () => {
    const script = `
      const crypto = require("node:crypto");
      const group = crypto.createDiffieHellmanGroup;
      crypto.createDiffieHellmanGroup = (name) => {
        if (name === "modp2") throw new Error("Unknown DH group");
        return group(name);
      };
      const { Client, Server } = require(${JSON.stringify(require.resolve("ssh2"))});
      const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
      const algorithms = { kex: ["diffie-hellman-group1-sha1"] };
      const server = new Server(
        { hostKeys: [privateKey.export({ type: "pkcs1", format: "pem" })], algorithms },
        (peer) => peer.on("authentication", (auth) => auth.accept()).on("error", () => {}),
      );
      server.listen(0, "127.0.0.1", () => {
        new Client()
          .on("ready", () => { console.log("ready"); process.exit(0); })
          .on("error", (error) => { console.log(error.message); process.exit(0); })
          .connect({ host: "127.0.0.1", port: server.address().port, username: "u", algorithms });
      });`;
    const output = execFileSync(process.execPath, ["-e", script], {
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(output.trim()).toBe("ready");
  });
});

describe("ssh2 pty window patch", () => {
  it("asks for little output ahead for a shell with a screen only", async () => {
    const { Client, Server, utils } = require("ssh2") as typeof import("ssh2");
    const windows: number[] = [];
    const server = new Server(
      { hostKeys: [utils.generateKeyPairSync("ed25519").private] },
      (peer) => {
        peer.on("error", () => {});
        peer.on("authentication", (auth) => auth.accept());
        peer.on("session", (accept) => {
          const session = accept();
          const open = (start: () => { outgoing: { window: number } }) => {
            const channel = start();
            windows.push(channel.outgoing.window);
            const out = channel as unknown as {
              write(data: Buffer): void;
              exit(code: number): void;
              end(): void;
            };
            out.write(Buffer.alloc(1024 * 1024, "y"));
            out.exit(0);
            out.end();
          };
          session.on("pty", (acceptPty) => acceptPty?.());
          session.on("shell", (start) => open(start as never));
          session.on("exec", (start) => open(start as never));
        });
      },
    );
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as { port: number };
    const conn = new Client();
    const read = (
      err: Error | undefined,
      stream: import("ssh2").ClientChannel,
    ) =>
      new Promise<number>((resolve, reject) => {
        if (err) return reject(err);
        let bytes = 0;
        stream.on("data", (chunk: Buffer) => (bytes += chunk.length));
        stream.on("close", () => resolve(bytes));
      });
    try {
      await new Promise<void>((done, fail) => {
        conn.on("ready", done).on("error", fail);
        conn.connect({ host: "127.0.0.1", port, username: "u" });
      });
      const sizes: number[] = [];
      for (const start of [
        (cb: import("ssh2").ClientCallback) => conn.shell({}, cb),
        (cb: import("ssh2").ClientCallback) =>
          conn.exec("x", { pty: true }, cb),
        (cb: import("ssh2").ClientCallback) => conn.exec("x", cb),
      ]) {
        sizes.push(
          await new Promise<number>((resolve, reject) => {
            start((err, stream) => read(err, stream).then(resolve, reject));
          }),
        );
      }
      expect(windows).toEqual([256 * 1024, 256 * 1024, 2 * 1024 * 1024]);
      expect(sizes).toEqual([1024 * 1024, 1024 * 1024, 1024 * 1024]);
    } finally {
      conn.end();
      server.close();
    }
  });
});

describe("ssh2 security key patch", () => {
  it("parses a security key public blob and keeps it byte for byte", () => {
    const blob = skPublicBlob();
    const key = ssh2.utils.parseKey(blob);
    expect(key).not.toBeInstanceOf(Error);
    expect(key.type).toBe(SK_ED);
    expect(Buffer.compare(key.getPublicSSH(), blob)).toBe(0);
  });

  it("sends flags and counter after the signature in publickey auth", async () => {
    const blob = skPublicBlob();
    const key = ssh2.utils.parseKey(blob);
    const trailer = Buffer.from([0x01, 0, 0, 0, 7]);
    const signature = Buffer.alloc(64, 9);
    (signature as Buffer & { skTrailer?: Buffer }).skTrailer = trailer;

    class FakeAgent extends ssh2.BaseAgent {
      getIdentities(cb: (err: Error | null, keys?: unknown[]) => void) {
        cb(null, [key]);
      }
      sign(
        _key: unknown,
        _data: Buffer,
        _opts: unknown,
        cb: (err: Error | null, sig?: Buffer) => void,
      ) {
        cb(null, signature);
      }
    }
    const hostKey = ssh2.utils.generateKeyPairSync("ed25519").private;
    const received = await new Promise<Buffer>((resolve) => {
      const server = new ssh2.Server({ hostKeys: [hostKey] }, (client: any) => {
        client.on("authentication", (ctx: any) => {
          if (ctx.method !== "publickey") return ctx.reject(["publickey"]);
          if (!ctx.signature) return ctx.accept();
          resolve(
            Buffer.concat([
              Buffer.from(ctx.key.data),
              Buffer.from(ctx.signature),
            ]),
          );
          ctx.reject();
        });
        client.on("error", () => {});
      });
      server.listen(0, "127.0.0.1", () => {
        const conn = new ssh2.Client();
        conn.on("error", () => {});
        conn.on("close", () => server.close());
        conn.connect({
          host: "127.0.0.1",
          port: server.address().port,
          username: "u",
          agent: new FakeAgent(),
          readyTimeout: 5000,
        });
      });
    });
    expect(
      Buffer.compare(
        received,
        Buffer.concat([blob, Buffer.alloc(64, 9), trailer]),
      ),
    ).toBe(0);
  });
});
