import crypto from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);

// The desktop app's BoringSSL throws when crypto.verify gets no hash for an
// EC or RSA key, and sigstore reports that as a failed check. @sigstore/core
// 4.0.2 names sha256 for those keys itself, the same default Node uses.
function installedVerify(): (
  data: Buffer,
  key: crypto.KeyObject,
  signature: Buffer,
  algorithm?: string,
) => boolean {
  const verifyDir = path.dirname(
    require.resolve("@sigstore/verify/package.json"),
  );
  const target = require.resolve("@sigstore/core/dist/crypto.js", {
    paths: [verifyDir],
  });
  return require(target).verify;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("@sigstore/core default digest", () => {
  it.each(["prime256v1", "secp384r1"])(
    "names a hash for an ECDSA %s key",
    (curve) => {
      const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", {
        namedCurve: curve,
      });
      const data = Buffer.from("rekor entry");
      const signature = crypto.sign("sha256", data, privateKey);
      const spy = vi.spyOn(crypto, "verify");
      const verify = installedVerify();
      expect(verify(data, publicKey, signature)).toBe(true);
      expect(spy).toHaveBeenCalled();
      expect(spy.mock.calls[0][0]).toBe("sha256");
      expect(verify(Buffer.from("other"), publicKey, signature)).toBe(false);
    },
  );

  it("names a hash for an RSA key", () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const data = Buffer.from("tsa token");
    const signature = crypto.sign("sha256", data, privateKey);
    const spy = vi.spyOn(crypto, "verify");
    expect(installedVerify()(data, publicKey, signature)).toBe(true);
    expect(spy.mock.calls[0][0]).toBe("sha256");
  });

  it("still checks ed25519, which takes no hash", () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const data = Buffer.from("checkpoint");
    const signature = crypto.sign(null, data, privateKey);
    expect(installedVerify()(data, publicKey, signature)).toBe(true);
  });
});
