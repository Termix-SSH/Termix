import Module, { createRequire } from "node:module";
import { createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
const require = createRequire(import.meta.url);
const {
  patchCryptoSource,
} = require("../../../../scripts/patch-ssh2-write.cjs");

const cryptoPath = require.resolve("ssh2/lib/protocol/crypto.js");
const installed = readFileSync(cryptoPath, "utf8");

type CryptoModule = {
  CIPHER_INFO: Record<string, { keyLen: number; ivLen: number }>;
  MAC_INFO: Record<string, { len: number; actualLen: number }>;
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

function writesFor(source: string, cipher: string, macName: string) {
  const ssh2 = loadCrypto(source);
  const cipherInfo = ssh2.CIPHER_INFO[cipher];
  const macInfo = ssh2.MAC_INFO[macName];
  const key = randomBytes(cipherInfo.keyLen);
  const iv = randomBytes(cipherInfo.ivLen);
  const macKey = randomBytes(macInfo.len);
  const writes: Buffer[] = [];
  const enc = ssh2.createCipher({
    outbound: {
      onWrite: (chunk: Uint8Array) => writes.push(Buffer.from(chunk)),
      cipherInfo,
      cipherKey: key,
      cipherIV: iv,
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
    expect(writes).toHaveLength(1);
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
    expect(writes).toHaveLength(1);
    expect(writes[0].subarray(0, 4).equals(plain.subarray(0, 4))).toBe(true);
    expect(writes[0].length).toBe(plain.length + 32);
  });

  it("splits the write without the patch", () => {
    const unpatched = installed.includes("// termix-one-write")
      ? null
      : installed;
    if (unpatched === null) return;
    const { writes } = writesFor(unpatched, "aes128-cbc", "hmac-sha1");
    expect(writes.length).toBeGreaterThan(1);
  });

  it("is idempotent", () => {
    const once = patchCryptoSource(installed);
    expect(patchCryptoSource(once)).toBe(once);
  });

  it("fails explicitly when ssh2 changes", () => {
    expect(() => patchCryptoSource("changed")).toThrow("review");
  });
});
