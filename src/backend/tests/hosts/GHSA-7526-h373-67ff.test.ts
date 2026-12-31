/** GHSA-7526-h373-67ff */
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { keyCostError, MAX_KEY_ROUNDS } from "../../hosts/key-cost.js";
import {
  parseSSHKey,
  preparePrivateKeyForSSH2,
} from "../../hosts/ssh-key-utils.js";

const phrase = "correct horse";

function field(value: Buffer | string): Buffer {
  const data = Buffer.from(value);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, data]);
}

const uint32 = (value: number) => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value);
  return out;
};

/** An encrypted OpenSSH key file that asks for this many bcrypt rounds. */
function openSshKey(rounds: number): string {
  const data = Buffer.concat([
    Buffer.from("openssh-key-v1\0"),
    field("aes256-ctr"),
    field("bcrypt"),
    field(Buffer.concat([field(Buffer.alloc(16, 7)), uint32(rounds)])),
    uint32(1),
    field(Buffer.concat([field("ssh-ed25519"), field(Buffer.alloc(32, 1))])),
    field(Buffer.alloc(128, 2)),
  ]);
  const lines = data.toString("base64").match(/.{1,70}/g)!;
  return `-----BEGIN OPENSSH PRIVATE KEY-----\n${lines.join("\n")}\n-----END OPENSSH PRIVATE KEY-----\n`;
}

function der(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const length = body.length < 128 ? [body.length] : [0x81, body.length];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}

const oid = (bytes: string) => der(0x06, Buffer.from(bytes, "hex"));

/** An encrypted PKCS#8 key that asks for this many PBKDF2 iterations. */
function pkcs8Key(iterations: number): string {
  const pbkdf2 = der(
    0x30,
    oid("2a864886f70d01050c"),
    der(
      0x30,
      der(0x04, Buffer.alloc(8, 7)),
      der(0x02, uint32(iterations)),
      der(0x30, oid("2a864886f70d0209"), der(0x05)),
    ),
  );
  const aes = der(
    0x30,
    oid("60864801650304012a"),
    der(0x04, Buffer.alloc(16, 3)),
  );
  const info = der(
    0x30,
    der(0x30, oid("2a864886f70d01050d"), der(0x30, pbkdf2, aes)),
    der(0x04, Buffer.alloc(64, 2)),
  );
  return `-----BEGIN ENCRYPTED PRIVATE KEY-----\n${info.toString("base64")}\n-----END ENCRYPTED PRIVATE KEY-----\n`;
}

describe("GHSA-7526-h373-67ff", () => {
  it("refuses an OpenSSH key with too many rounds before unlocking it", () => {
    const key = openSshKey(1000);

    expect(parseSSHKey(key, phrase).error).toMatch(/too much work/);
    expect(() => preparePrivateKeyForSSH2(key, phrase)).toThrow(
      /too much work/,
    );
    expect(keyCostError(openSshKey(0xffffffff))).toMatch(/too much work/);
  });

  it("allows the rounds ssh-keygen and careful people use", () => {
    for (const rounds of [16, 24, 100, MAX_KEY_ROUNDS]) {
      expect(keyCostError(openSshKey(rounds))).toBeNull();
    }
  });

  it("refuses a PKCS#8 key with too many iterations", () => {
    expect(() =>
      preparePrivateKeyForSSH2(pkcs8Key(20_000_000), phrase),
    ).toThrow(/too much work/);
    expect(keyCostError(pkcs8Key(100_000))).toBeNull();
  });

  it("still unlocks a key openssl wrote", () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const pem = privateKey.export({
      type: "pkcs8",
      format: "pem",
      cipher: "aes-256-cbc",
      passphrase: phrase,
    }) as string;

    expect(String(preparePrivateKeyForSSH2(pem, phrase))).toContain("OPENSSH");
  });
});
