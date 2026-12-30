import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseSSHKey } from "../../hosts/ssh-key-utils.js";

const b64 = (text: string) => Buffer.from(text, "binary").toString("base64");
const pem = (label: string, body: string) =>
  `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----`;

const curve = (namedCurve: string) =>
  generateKeyPairSync("ec", { namedCurve }).privateKey;
const REAL: [string, KeyObject][] = [
  ["ssh-rsa", generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey],
  ["ssh-ed25519", generateKeyPairSync("ed25519").privateKey],
  ["ecdsa-sha2-nistp256", curve("prime256v1")],
  ["ecdsa-sha2-nistp384", curve("secp384r1")],
  ["ecdsa-sha2-nistp521", curve("secp521r1")],
];

describe("private key type when the parser can't read the key", () => {
  it.each([
    ...REAL.map(([type]) => [
      `${type} in an OpenSSH body`,
      pem("OPENSSH PRIVATE KEY", b64(`xx${type}xx`)),
      type,
    ]),
    [
      "openssh with nothing known",
      pem("OPENSSH PRIVATE KEY", b64("nothing")),
      "ssh-rsa",
    ],
    ["pkcs1 rsa", pem("RSA PRIVATE KEY", "AAAA"), "ssh-rsa"],
    ["dsa", pem("DSA PRIVATE KEY", "AAAA"), "ssh-dss"],
    ["sec1 ec", pem("EC PRIVATE KEY", "AAAA"), "ecdsa-sha2-nistp256"],
  ])("%s", (_name, key, type) => {
    const info = parseSSHKey(key);
    expect(info.keyType).toBe(type);
    expect(info.success).toBe(true);
    expect(info.publicKey).toBe("");
  });

  it.each(REAL)("reads the type of a PKCS#8 %s key", (type, key) => {
    const plain = key.export({ type: "pkcs8", format: "pem" }).toString();
    expect(parseSSHKey(plain)).toMatchObject({ success: true, keyType: type });

    const locked = key
      .export({
        type: "pkcs8",
        format: "pem",
        cipher: "aes-256-cbc",
        passphrase: "right",
      })
      .toString();
    expect(parseSSHKey(locked, "right")).toMatchObject({
      success: true,
      keyType: type,
    });
    for (const passphrase of [undefined, "wrong"]) {
      const info = parseSSHKey(locked, passphrase);
      expect(info.success).toBe(false);
      expect(info.error).toMatch(/passphrase/);
    }
  });

  it("does not guess at a damaged PKCS#8 key", () => {
    expect(parseSSHKey(pem("PRIVATE KEY", "QUJD")).success).toBe(false);
  });

  it("says plainly when it can't tell what a key is", () => {
    const info = parseSSHKey("not a key at all");
    expect(info.success).toBe(false);
    expect(info.keyType).toBe("unknown");
    expect(info.error).toBeTruthy();
  });

  it("explains PuTTY keys", () => {
    const info = parseSSHKey(
      "PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\nComment: x\nPublic-Lines: 1\nAAAA\nPrivate-Lines: 1\nAAAA\nPrivate-MAC: 00",
    );
    expect(info.success).toBe(false);
    expect(info.error).toMatch(/putty/i);
  });
});
