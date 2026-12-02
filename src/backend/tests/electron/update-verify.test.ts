import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import {
  envelopeFor,
  makeCert,
  makeOnlineKey,
  makeRevocations,
  makeRoot,
  rootsFor,
} from "../fixtures/trust-chain.js";

const require = createRequire(import.meta.url);
const uv = require("../../../../electron/update-verify.cjs");

const root = makeRoot();
const roots = rootsFor([root]);
const releaseKey = makeOnlineKey();
const releaseCert = makeCert(root, releaseKey, { role: "releases" });

const yml = Buffer.from("version: 26.12.0\npath: Termix-Setup.exe\n");
const installer = Buffer.from("installer bytes");

function sumsFor(files: Record<string, Buffer>) {
  return Buffer.from(
    Object.entries(files)
      .map(([name, data]) => `${uv.sha256(data)}  ${name}`)
      .join("\n") + "\n",
  );
}

/** The release key's envelope over SHA256SUMS, made after overrides. */
function chainSig(sums: Buffer, key = releaseKey, cert = releaseCert) {
  return Buffer.from(JSON.stringify(envelopeFor(sums, key, cert)));
}

function release(
  overrides: Record<string, Buffer | null> = {},
  sign: (sums: Buffer) => Buffer | null = (sums) => chainSig(sums),
) {
  const assets: Record<string, Buffer | null> = {
    "latest.yml": yml,
    "Termix-Setup.exe": installer,
    SHA256SUMS: sumsFor({ "latest.yml": yml, "Termix-Setup.exe": installer }),
    "SHA256SUMS.sigstore.json": Buffer.from("{}"),
    ...overrides,
  };
  if (!("SHA256SUMS.sig" in overrides) && assets.SHA256SUMS) {
    assets["SHA256SUMS.sig"] = sign(assets.SHA256SUMS);
  }
  return vi.fn(async (_tag: string, name: string) => assets[name] ?? null);
}

function verifier(
  fetchAsset = release(),
  verifyBundle = vi.fn(async () => ({})),
  fetchRevocations: () => Promise<unknown> = async () => null,
) {
  return {
    fetchAsset,
    verifyBundle,
    ...uv.createReleaseVerifier({
      fetchAsset,
      verifyBundle,
      fetchRevocations,
      fs,
      roots,
    }),
  };
}

const target = { tag: "v26.12.0", channelFile: "latest.yml" };

describe("verifyRelease", () => {
  it("passes a release whose channel file matches the signed sums", async () => {
    const v = verifier();
    const result = await v.verifyRelease(target);
    expect(result.sums.get("latest.yml")).toBe(uv.sha256(yml));
    expect(v.verifyBundle).toHaveBeenCalledWith({}, expect.any(Buffer));
  });

  it("calls a release without signed sums unsigned", async () => {
    const v = verifier(release({ "SHA256SUMS.sigstore.json": null }));
    await expect(v.verifyRelease(target)).rejects.toMatchObject({
      code: "unsigned",
    });
  });

  it("refuses a bad signature", async () => {
    const v = verifier(
      release(),
      vi.fn(async () => {
        throw new Error("bad");
      }),
    );
    await expect(v.verifyRelease(target)).rejects.toMatchObject({
      code: "signature",
    });
  });

  it("refuses a channel file that was swapped", async () => {
    const v = verifier(
      release({ "latest.yml": Buffer.from("path: evil.exe") }),
    );
    await expect(v.verifyRelease(target)).rejects.toMatchObject({
      code: "mismatch",
    });
  });

  it("refuses a channel file the sums do not list", async () => {
    const v = verifier(
      release({ SHA256SUMS: sumsFor({ "Termix-Setup.exe": installer }) }),
    );
    await expect(v.verifyRelease(target)).rejects.toMatchObject({
      code: "mismatch",
    });
  });

  it("calls a release without the release key signature unsigned", async () => {
    const v = verifier(release({}, () => null));
    await expect(v.verifyRelease(target)).rejects.toMatchObject({
      code: "unsigned",
    });
  });

  it("refuses sums signed by a key no root certified", async () => {
    const stranger = makeRoot();
    const v = verifier(
      release({}, (sums) =>
        chainSig(
          sums,
          releaseKey,
          makeCert(stranger, releaseKey, { role: "releases" }),
        ),
      ),
    );
    await expect(v.verifyRelease(target)).rejects.toMatchObject({
      code: "signature",
    });
  });

  it("refuses a plugin key used to sign a release", async () => {
    const v = verifier(
      release({}, (sums) =>
        chainSig(
          sums,
          releaseKey,
          makeCert(root, releaseKey, { role: "plugins" }),
        ),
      ),
    );
    await expect(v.verifyRelease(target)).rejects.toMatchObject({
      code: "signature",
    });
  });

  it("refuses a release key whose certificate expired", async () => {
    const expired = makeCert(root, releaseKey, {
      role: "releases",
      expires: "2026-01-02T00:00:00Z",
    });
    const v = verifier(
      release({}, (sums) => chainSig(sums, releaseKey, expired)),
    );
    await expect(v.verifyRelease(target)).rejects.toMatchObject({
      code: "signature",
    });
  });

  it("refuses a release signature over other sums", async () => {
    const v = verifier(
      release({}, () => chainSig(Buffer.from("other sums\n"))),
    );
    await expect(v.verifyRelease(target)).rejects.toMatchObject({
      code: "signature",
    });
  });

  it("refuses a release key on the revocation list", async () => {
    const list = makeRevocations(root, { keys: [{ keyId: releaseKey.keyId }] });
    const v = verifier(release(), undefined, async () => list);
    await expect(v.verifyRelease(target)).rejects.toMatchObject({
      code: "signature",
    });
  });

  it("still checks when the revocation list can't be fetched or is forged", async () => {
    const offline = verifier(release(), undefined, async () => {
      throw new Error("offline");
    });
    await expect(offline.verifyRelease(target)).resolves.toBeTruthy();
    const forged = makeRevocations(makeRoot(), {
      keys: [{ keyId: releaseKey.keyId }],
    });
    const v = verifier(release(), undefined, async () => forged);
    await expect(v.verifyRelease(target)).resolves.toBeTruthy();
  });

  it("refuses junk in the sums file", async () => {
    const v = verifier(release({ SHA256SUMS: Buffer.from("nope\n") }));
    await expect(v.verifyRelease(target)).rejects.toMatchObject({
      code: "signature",
    });
  });
});

describe("verifyDownload", () => {
  function file(data: Buffer) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-update-"));
    const p = path.join(dir, "Termix-Setup.exe");
    fs.writeFileSync(p, data);
    return p;
  }

  it("passes a download matching a file the channel names", async () => {
    const v = verifier();
    const verified = await v.verifyRelease(target);
    await expect(
      v.verifyDownload(verified, {
        downloadedFile: file(installer),
        files: [{ url: "Termix-Setup.exe" }],
      }),
    ).resolves.toBe("Termix-Setup.exe");
  });

  it("refuses a changed download", async () => {
    const v = verifier();
    const verified = await v.verifyRelease(target);
    await expect(
      v.verifyDownload(verified, {
        downloadedFile: file(Buffer.from("other")),
        files: [{ url: "Termix-Setup.exe" }],
      }),
    ).rejects.toMatchObject({ code: "mismatch" });
  });

  it("refuses when the release was never checked", async () => {
    const v = verifier();
    await expect(
      v.verifyDownload(null, { downloadedFile: file(installer), files: [] }),
    ).rejects.toMatchObject({ code: "mismatch" });
  });
});

describe("signer identity", () => {
  it.each([
    "https://github.com/Termix-SSH/Termix/.github/workflows/release.yml@refs/heads/dev-26.12.0",
    "https://github.com/Termix-SSH/Termix/.github/workflows/release.yml@refs/heads/main",
    "https://github.com/Termix-SSH/Termix/.github/workflows/release.yml@refs/tags/v26.12.0",
  ])("accepts %s", (san) => {
    expect(uv.SIGNER_IDENTITY.test(san)).toBe(true);
  });

  it.each([
    "https://github.com/evil/Termix/.github/workflows/release.yml@refs/heads/main",
    "https://github.com/Termix-SSH/Termix/.github/workflows/electron.yml@refs/heads/main",
    "https://github.com/Termix-SSH/Termix-Registry/.github/workflows/release.yml@refs/heads/main",
    "https://github.com/Termix-SSH/Termix/.github/workflows/release.yml@refs/pull/1/merge",
    "https://github.com/Termix-SSH/Termix/.github/workflows/release.yml@refs/heads/main x",
  ])("refuses %s", (san) => {
    expect(uv.SIGNER_IDENTITY.test(san)).toBe(false);
  });

  it("only trusts the GitHub Actions issuer", () => {
    expect(uv.SIGNER_ISSUER).toBe(
      "https://token.actions.githubusercontent.com",
    );
  });
});

// Real Sigstore checks need the network for the TUF trust root, so they run
// only when asked: LIVE_SIGSTORE=1 npx vitest run <this file>
describe.runIf(process.env.LIVE_SIGSTORE === "1")(
  "real Sigstore bundle",
  () => {
    const bundle = JSON.parse(
      fs.readFileSync(
        path.join(
          import.meta.dirname,
          "fixtures/sigstore-js-provenance.sigstore.json",
        ),
        "utf8",
      ),
    );
    const cachePath = fs.mkdtempSync(path.join(os.tmpdir(), "termix-tuf-"));

    it("accepts a good bundle for the identity that signed it", async () => {
      const check = uv.sigstoreBundleVerifier({
        cachePath,
        identity: /^https:\/\/github\.com\/sigstore\/sigstore-js\//,
      });
      await expect(check(bundle)).resolves.toBeTruthy();
    }, 60000);

    it("refuses the same good bundle for Termix's release identity", async () => {
      const check = uv.sigstoreBundleVerifier({ cachePath });
      await expect(check(bundle)).rejects.toThrow();
    }, 60000);

    it("refuses a bundle whose signature was changed", async () => {
      const broken = structuredClone(bundle);
      const sig = broken.dsseEnvelope.signatures[0];
      sig.sig = Buffer.from("x".repeat(64)).toString("base64");
      const check = uv.sigstoreBundleVerifier({
        cachePath,
        identity: /^https:\/\/github\.com\/sigstore\/sigstore-js\//,
      });
      await expect(check(broken)).rejects.toThrow();
    }, 60000);
  },
);

describe("stale Sigstore trust root", () => {
  function fakeSigstore(verify: () => unknown) {
    const getTrustedRoot = vi.fn(async () => ({}));
    return {
      getTrustedRoot,
      load: () => ({
        getTrustedRoot,
        bundleFromJSON: (b: unknown) => b,
        toSignedEntity: (b: unknown) => b,
        toTrustMaterial: (r: unknown) => r,
        Verifier: class {
          verify = verify;
        },
      }),
    };
  }

  it("clears the cache once and checks again", async () => {
    let calls = 0;
    const fake = fakeSigstore(() => {
      calls++;
      if (calls === 1)
        throw new Error("inclusion promise could not be verified");
      return { ok: true };
    });
    const removeCache = vi.fn();
    const check = uv.sigstoreBundleVerifier({
      cachePath: "/tmp/tuf",
      load: fake.load,
      removeCache,
    });
    await expect(check({}, Buffer.from("x"))).resolves.toEqual({ ok: true });
    expect(removeCache).toHaveBeenCalledWith("/tmp/tuf");
    expect(fake.getTrustedRoot).toHaveBeenCalledTimes(2);
  });

  it("still refuses a bundle that fails after the refresh", async () => {
    const fake = fakeSigstore(() => {
      throw new Error("bad signature");
    });
    const removeCache = vi.fn();
    const check = uv.sigstoreBundleVerifier({
      cachePath: "/tmp/tuf",
      load: fake.load,
      removeCache,
    });
    await expect(check({}, Buffer.from("x"))).rejects.toThrow("bad signature");
    await expect(check({}, Buffer.from("x"))).rejects.toThrow("bad signature");
    expect(removeCache).toHaveBeenCalledTimes(1);
  });
});
