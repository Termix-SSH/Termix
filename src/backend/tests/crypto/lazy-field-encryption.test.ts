import { describe, expect, it } from "vitest";
import crypto from "crypto";
import { FieldCrypto } from "../../crypto/field-crypto.js";
import { LazyFieldEncryption } from "../../crypto/lazy-field-encryption.js";

const kek = crypto.randomBytes(32);
const other = crypto.randomBytes(32);

describe("isPlaintextField", () => {
  it("treats only full encrypted records as encrypted", () => {
    const sealed = FieldCrypto.encryptField("pw", kek, "1", "password");
    expect(LazyFieldEncryption.isPlaintextField(sealed)).toBe(false);
    expect(LazyFieldEncryption.isPlaintextField("hunter2")).toBe(true);
    expect(LazyFieldEncryption.isPlaintextField('{"data":"x"}')).toBe(true);
    expect(LazyFieldEncryption.isPlaintextField("")).toBe(false);
  });
});

describe("safeGetFieldValue", () => {
  it("decrypts, passes plaintext through and handles empty values", () => {
    const sealed = FieldCrypto.encryptField("pw", kek, "1", "password");
    expect(
      LazyFieldEncryption.safeGetFieldValue(sealed, kek, "1", "password"),
    ).toBe("pw");
    expect(
      LazyFieldEncryption.safeGetFieldValue("plain", kek, "1", "password"),
    ).toBe("plain");
    expect(
      LazyFieldEncryption.safeGetFieldValue("", kek, "1", "password"),
    ).toBe("");
  });

  it("reads values sealed under the old snake_case field name", () => {
    const sealed = FieldCrypto.encryptField("k", kek, "2", "key_password");
    expect(
      LazyFieldEncryption.safeGetFieldValue(sealed, kek, "2", "keyPassword"),
    ).toBe("k");
  });

  it("gives an empty secret instead of failing when the key is wrong", () => {
    const sealed = FieldCrypto.encryptField("pw", other, "1", "password");
    expect(
      LazyFieldEncryption.safeGetFieldValue(sealed, kek, "1", "password"),
    ).toBe("");
  });

  it("throws for a non secret field it can't open", () => {
    const sealed = FieldCrypto.encryptField("x", other, "1", "notes");
    expect(() =>
      LazyFieldEncryption.safeGetFieldValue(sealed, kek, "1", "notes"),
    ).toThrow();
  });
});

describe("sealField", () => {
  const open = (value: string, name = "privateKey") =>
    FieldCrypto.decryptField(value, kek, "1", name);

  it("seals plaintext and leaves current values alone", () => {
    const fresh = LazyFieldEncryption.sealField("pw", kek, "1", "password");
    expect(open(fresh, "password")).toBe("pw");
    expect(LazyFieldEncryption.sealField(fresh, kek, "1", "password")).toBe(
      fresh,
    );
  });

  it("reseals values kept under the old field name", () => {
    const old = FieldCrypto.encryptField("k", kek, "1", "private_key");
    const next = LazyFieldEncryption.sealField(old, kek, "1", "privateKey");
    expect(next).not.toBe(old);
    expect(open(next)).toBe("k");
  });

  it("keeps a value it can't open as it is", () => {
    for (const name of ["password", "privateKey"]) {
      const foreign = FieldCrypto.encryptField("x", other, "1", name);
      expect(LazyFieldEncryption.sealField(foreign, kek, "1", name)).toBe(
        foreign,
      );
    }
  });
});
