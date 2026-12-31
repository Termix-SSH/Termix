/**
 * Features built into core keep their plugin ids. A plugin package with one of
 * those ids, shipped, dropped in the data folder or signed, never loads; its
 * files stay where they are.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as tar from "tar";
import { createFixturePlugin } from "./fixture-plugin.js";
import { BuiltInFeatureIdError } from "../../plugins/install-checks.js";
import { PluginLoader } from "../../plugins/loader.js";
import { BUILT_IN_FEATURES } from "../../features/list.js";

const testKey = vi.hoisted(() => ({
  privateKey: null as crypto.KeyObject | null,
  key: { id: "test", publicKey: "", addedIn: "2.9.0" },
}));

vi.mock("../../plugins/trust.js", async (importActual) => {
  const actual = await importActual<typeof import("../../plugins/trust.js")>();
  const verify = (buffer: Buffer, sha256: string, signature: string) =>
    actual.verifyPluginArtifact(buffer, sha256, signature, [testKey.key]);
  return {
    ...actual,
    verifyPluginArtifact: verify,
    verifyAnyTrusted: (buffer: Buffer, sha256: string, signature: string) => {
      const result = verify(buffer, sha256, signature);
      return result.ok === true ? { ...result, tier: "official" } : result;
    },
  };
});

const runtime = vi.hoisted(() => ({ fail: new Set<string>() }));

const startFeature = async (manifest: { id: string }) => {
  if (runtime.fail.has(manifest.id)) throw new Error("could not open table");
  const { createPluginHandle } = await import("../../plugins/ctx.js");
  return createPluginHandle(manifest.id, { activate: () => undefined });
};

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentPluginStorageRepository: () => ({
    get: async () => null,
    set: async () => {},
    delete: async () => false,
    listKeys: async () => [],
  }),
}));

{
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  testKey.privateKey = privateKey;
  testKey.key.publicKey = publicKey
    .export({ format: "der", type: "spki" })
    .subarray(12)
    .toString("base64");
}

const cleanups: Array<() => void> = [];

function tempRoot(prefix: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function setup() {
  const bundled = tempRoot("termix-bundled-");
  const data = tempRoot("termix-data-");
  const userDir = path.join(data, "plugins");
  fs.mkdirSync(userDir, { recursive: true });
  process.env.TERMIX_BUNDLED_PLUGINS_DIR = bundled;
  process.env.DATA_DIR = data;
  return { bundled, userDir };
}

/** A signed <id>-<version>.tmxplug, as the registry would ship it. */
async function signedArtifact(dir: string, id: string, version: string) {
  const build = tempRoot("termix-build-");
  createFixturePlugin({ id, root: build, manifestOverrides: { version } });
  const file = path.join(dir, `${id}-${version}.tmxplug`);
  await tar.c({ gzip: true, file, cwd: path.join(build, id) }, [
    "manifest.json",
    "backend",
  ]);
  const digest = crypto
    .createHash("sha256")
    .update(fs.readFileSync(file))
    .digest();
  fs.writeFileSync(
    `${file}.sig`,
    crypto.sign(null, digest, testKey.privateKey!).toString("base64"),
  );
  return file;
}

afterEach(() => {
  runtime.fail.clear();
  delete process.env.TERMIX_BUNDLED_PLUGINS_DIR;
  delete process.env.DATA_DIR;
  while (cleanups.length) cleanups.pop()?.();
});

describe("built-in features in the loader", () => {
  it("lists every built-in with its version, loaded from core", async () => {
    setup();
    const loader = new PluginLoader({ startFeature });
    const loaded = await loader.loadAll();

    for (const { manifest } of BUILT_IN_FEATURES) {
      const plugin = loader.get(manifest.id);
      expect(plugin).toMatchObject({
        source: "builtin",
        state: "loaded",
        manifest: { version: manifest.version },
      });
      expect(loaded.filter((p) => p.id === manifest.id)).toHaveLength(1);
    }
    expect(loader.bundledIds().has("totp")).toBe(false);
  });

  it("ignores shipped and dropped-in copies and leaves their files", async () => {
    const { bundled, userDir } = setup();
    createFixturePlugin({ id: "totp", root: bundled });
    createFixturePlugin({ id: "webauthn", root: userDir });
    createFixturePlugin({ id: "notes", root: userDir });

    const loader = new PluginLoader({ startFeature });
    await loader.loadAll();

    expect(loader.get("totp")?.source).toBe("builtin");
    expect(loader.get("webauthn")?.source).toBe("builtin");
    expect(loader.get("notes")?.source).toBe("user");
    expect(loader.bundledVersion("totp")).toBeUndefined();
    expect(fs.existsSync(path.join(bundled, "totp", "manifest.json"))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(userDir, "webauthn", "manifest.json"))).toBe(
      true,
    );
    expect(loader.skipped()).toEqual([]);
  });

  it("never loads a signed, newer package with a built-in id", async () => {
    const { userDir } = setup();
    const file = await signedArtifact(userDir, "host-status", "99.0.0");

    const loader = new PluginLoader({ startFeature });
    await loader.loadAll();

    const plugin = loader.get("host-status");
    expect(plugin?.source).toBe("builtin");
    expect(plugin?.artifact).toBeUndefined();
    expect(plugin?.manifest.version).not.toBe("99.0.0");
    expect(fs.existsSync(file)).toBe(true);
  });

  it("knows an old package by its name and never opens it", async () => {
    const { userDir } = setup();
    fs.writeFileSync(path.join(userDir, "totp.tmxplug"), "not an archive");
    const loader = new PluginLoader({ startFeature });
    await loader.loadAll();

    expect(loader.get("totp")?.source).toBe("builtin");
    expect(loader.skipped()).toEqual([]);
  });

  it("refuses a built-in id from a folder or the shipped copy", async () => {
    const { userDir } = setup();
    const fixture = createFixturePlugin({ id: "totp", root: userDir });
    const loader = new PluginLoader({ startFeature });

    await expect(loader.load(fixture.dir, "user")).rejects.toBeInstanceOf(
      BuiltInFeatureIdError,
    );
    await expect(loader.loadBundled("webauthn")).rejects.toBeInstanceOf(
      BuiltInFeatureIdError,
    );
  });

  it("marks a failing built-in broken and starts everything else", async () => {
    const { bundled } = setup();
    createFixturePlugin({ id: "notes", root: bundled });
    runtime.fail.add("totp");
    const loader = new PluginLoader({ startFeature });
    await loader.loadAll();

    const result = await loader.activateAll(["totp", "webauthn", "notes"]);

    expect(result.failed.get("totp")).toBe("could not open table");
    expect(loader.get("totp")).toMatchObject({
      state: "failed",
      lastError: "could not open table",
    });
    expect(result.activated.sort()).toEqual(["notes", "webauthn"]);
  });
});
