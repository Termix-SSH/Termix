import { createCipheriv, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  aesCmac,
  Cipher,
  cipherKeyBytes,
  deriveKey,
  hmacMd5,
  md4,
  nonceBytes,
  rc4,
  seal,
  unseal,
} from "../../../features/file-manager/remote-fs/smb/crypto.js";
import { utf16 } from "../../../features/file-manager/remote-fs/smb/wire.js";

const hex = (text: string) => Buffer.from(text, "hex");

describe("SMB crypto", () => {
  it("matches the MD4 examples in RFC 1320", () => {
    for (const [text, hash] of [
      ["", "31d6cfe0d16ae931b73c59d7e0c089c0"],
      ["abc", "a448017aaf21d8525fc10ae87aa6729d"],
      [
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
        "043f8582f241db351ce627e153e7f0e4",
      ],
    ]) {
      expect(md4(Buffer.from(text)).toString("hex")).toBe(hash);
    }
  });

  it("matches the NTLMv2 key example in MS-NLMP", () => {
    const key = hmacMd5(md4(utf16("Password")), utf16("USER"), utf16("Domain"));
    expect(key.toString("hex")).toBe("0c868a403bfd7a93a3001ef22ef02e3f");
  });

  it("matches a known RC4 result", () => {
    expect(
      rc4(Buffer.from("Key"), Buffer.from("Plaintext")).toString("hex"),
    ).toBe("bbf316e8d940af0ad3");
  });

  it("matches the AES-CMAC examples in RFC 4493", () => {
    const key = hex("2b7e151628aed2a6abf7158809cf4f3c");
    const message = hex(
      "6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e5130c81c46a35ce411e5fbc1191a0a52eff69f2445df4f9b17ad2b417be66c3710",
    );
    for (const [length, mac] of [
      [0, "bb1d6929e95937287fa37d129b756746"],
      [16, "070a16b46b4d4144f79bdd9dd04a287c"],
      [40, "dfa66747de9ae63030ca32611497c827"],
      [64, "51f0bebf7e3b9d92fc49741779363cfe"],
    ] as const) {
      expect(aesCmac(key, message.subarray(0, length)).toString("hex")).toBe(
        mac,
      );
    }
  });

  it("matches the SMB 3.0 signing key Microsoft gives as an example", () => {
    expect(
      deriveKey(
        hex("7cd451825d0450d235424e44ba6e78cc"),
        "SMB2AESCMAC",
        "SmbSign",
        16,
      ).toString("hex"),
    ).toBe("0b7e9c5cac36c0f6ea9ab275298cedce");
  });

  it("makes the same AES-CCM as OpenSSL", () => {
    for (const id of [Cipher.aes128Ccm, Cipher.aes256Ccm]) {
      for (const length of [0, 1, 15, 16, 17, 4096, 70_001]) {
        const key = randomBytes(cipherKeyBytes(id));
        const nonce = randomBytes(11);
        const aad = randomBytes(32);
        const plain = randomBytes(length);
        const own = seal(id, key, nonce, aad, plain);
        const openssl = createCipheriv(
          id === Cipher.aes128Ccm ? "aes-128-ccm" : "aes-256-ccm",
          key,
          nonce,
          { authTagLength: 16 },
        );
        openssl.setAAD(aad, { plaintextLength: length });
        const data = openssl.update(plain);
        openssl.final();
        expect(own.data.equals(data)).toBe(true);
        expect(own.tag.equals(openssl.getAuthTag())).toBe(true);
      }
    }
  });

  it("opens what it sealed and refuses anything changed", () => {
    for (const id of Object.values(Cipher)) {
      const key = randomBytes(cipherKeyBytes(id));
      const nonce = randomBytes(nonceBytes(id));
      const aad = randomBytes(32);
      const plain = randomBytes(100);
      const { data, tag } = seal(id, key, nonce, aad, plain);
      const open = (d: Buffer, t: Buffer, a: Buffer) =>
        unseal(id, key, nonce, a, d, t);
      const flip = (value: Buffer) => {
        const out = Buffer.from(value);
        out[5] ^= 1;
        return out;
      };
      expect(open(data, tag, aad)?.equals(plain)).toBe(true);
      expect(open(flip(data), tag, aad)).toBeNull();
      expect(open(data, flip(tag), aad)).toBeNull();
      expect(open(data, tag, flip(aad))).toBeNull();
    }
  });
});
