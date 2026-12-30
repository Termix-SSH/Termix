import { describe, expect, it, vi } from "vitest";
import { generateSshKeyPair } from "../../plugins/sdk/ssh-keys.js";

const resolve = vi.fn(async (_userId: string, ref: string) => `real:${ref}`);
vi.mock("../../hosts/external-secrets.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveSecretReference: (userId: string, ref: string) => resolve(userId, ref),
}));

const { parseKeyForStorage, resolveKeyReferences, unreadableKeyMessage } =
  await import("../../hosts/stored-ssh-key.js");

describe("parseKeyForStorage", () => {
  it("accepts a secret reference without parsing it", () => {
    expect(parseKeyForStorage(" op://v/i/private_key ")).toEqual({
      success: true,
      privateKey: "op://v/i/private_key",
      publicKey: "",
      keyType: "",
      reference: true,
    });
  });

  it("does not try to open a real key with a referenced passphrase", () => {
    const result = parseKeyForStorage("-----BEGIN...", "op://v/i/pass");
    expect(result).toMatchObject({ success: true, reference: true });
  });

  it("parses anything else as a key", () => {
    const result = parseKeyForStorage("not a key");
    expect(result.success).toBe(false);
    expect(result.reference).toBe(false);
  });
});

describe("resolveKeyReferences", () => {
  it("resolves only the values that are references", async () => {
    expect(await resolveKeyReferences("u1", "op://v/i/key", "plain")).toEqual({
      key: "real:op://v/i/key",
      passphrase: "plain",
    });
    expect(resolve).toHaveBeenCalledTimes(1);
  });
});

describe("keys that could never sign in", () => {
  it("says a security key file is one", () => {
    const body = Buffer.from("x sk-ssh-ed25519@openssh.com x").toString(
      "base64",
    );
    const label = "OPENSSH PRIVATE KEY";
    const result = parseKeyForStorage(
      `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----`,
    );
    expect(result.success).toBe(false);
    expect(unreadableKeyMessage(result.error)).toMatch(/^This is a security/);
  });

  it.each(["ssh-ed25519", "ecdsa-sha2-nistp256"] as const)(
    "checks the passphrase of an %s key",
    (type) => {
      const { privateKey } = generateSshKeyPair(type, { passphrase: "right" });
      expect(parseKeyForStorage(privateKey, "right")).toMatchObject({
        success: true,
        publicKey: expect.stringContaining(type),
      });
      // Without one, connecting asks for it.
      expect(parseKeyForStorage(privateKey).success).toBe(true);
      const wrong = parseKeyForStorage(privateKey, "wrong");
      expect(wrong.success).toBe(false);
      expect(unreadableKeyMessage(wrong.error)).toBe(
        "The passphrase does not open this key",
      );
    },
  );
});
