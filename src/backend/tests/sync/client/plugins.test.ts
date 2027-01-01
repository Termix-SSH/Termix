import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  setTrustRootsForTests,
  verifyAnyTrusted,
} from "../../../plugins/trust.js";
import type { ChainTier } from "../../../plugins/trust-chain.js";
import {
  envelopeFor,
  makeCert,
  makeOnlineKey,
  makeRoot,
  rootsFor,
} from "../../fixtures/trust-chain.js";

const state = vi.hoisted(() => ({
  dir: "",
  loaded: new Map<string, Record<string, unknown>>(),
  enabled: new Set<string>(),
  install: vi.fn(),
  officialMirror: vi.fn(),
  fetch: vi.fn(),
  loadBundled: vi.fn(),
  syncedKeys: vi.fn(async (_keys: unknown[]) => {}),
  syncedOnlyKeys: new Set<string>(),
  grants: [] as string[],
  manifest: vi.fn(),
  deviceOff: new Set<string>(),
}));

vi.mock("../../../plugins/manage.js", async (original) => ({
  ...(await original<object>()),
  loadOfficialMirror: state.officialMirror,
}));
vi.mock("../../../logging/logger.js", () => ({
  syncLogger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../notify/core-notify.js", () => ({
  sendCoreAlert: vi.fn(async () => {}),
}));
vi.mock("../../../plugins/paths.js", () => ({
  getPluginsDir: () => state.dir,
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentPluginRepository: () => ({
    findById: async (id: string) => ({
      state: state.enabled.has(id) ? "enabled" : "disabled",
    }),
  }),
  createCurrentPluginPermissionGrantRepository: () => ({
    listByPlugin: async () => [],
    grant: async ({ capability }: { capability: string }) =>
      void state.grants.push(capability),
  }),
}));
vi.mock("../../../sync/client/device-plugins.js", () => ({
  isDeviceOffPlugin: async (id: string) => state.deviceOff.has(id),
}));
vi.mock("../../../plugins/artifact-manifest.js", () => ({
  readArtifactManifest: state.manifest,
}));
vi.mock("../../../plugins/registries.js", () => ({
  setSyncedRegistryKeys: state.syncedKeys,
  isLocallyTrustedPluginKey: (keyId: string) =>
    keyId === "local-key" && !state.syncedOnlyKeys.has(keyId),
}));
vi.mock("../../../sync/client/http.js", () => ({
  remoteFetch: state.fetch,
  remoteJson: vi.fn(),
}));
vi.mock("../../../plugins/runtime.js", () => ({
  getPluginRuntime: () => ({
    loader: {
      get: (id: string) => state.loaded.get(id),
      list: () => [...state.loaded.values()],
      loadBundled: state.loadBundled,
    },
  }),
}));
vi.mock("../../../plugins/activation.js", () => ({
  installPluginArtifact: state.install,
  registerLoadedPlugins: vi.fn(async () => {}),
  unloadPlugin: vi.fn(async (id: string) => {
    state.loaded.delete(id);
  }),
}));
vi.mock("../../../plugins/index.js", () => ({
  setPluginEnabled: vi.fn(async (id: string, on: boolean) => {
    if (on) state.enabled.add(id);
    else state.enabled.delete(id);
  }),
}));

const { mirrorPlugins, isServerManaged } =
  await import("../../../sync/client/plugins.js");
const { remoteJson } = await import("../../../sync/client/http.js");
const { sendCoreAlert } = await import("../../../notify/core-notify.js");

const bundled = {
  id: "sample-bundle",
  source: "bundled",
  state: "active",
  manifest: { id: "sample-bundle", version: "1.0.0", capabilities: [] },
};

function serverHas(version: string) {
  vi.mocked(remoteJson).mockResolvedValue({
    plugins: [
      {
        id: "sample-bundle",
        name: "Sample Bundle",
        version,
        source: "bundled",
        artifact: true,
        enabled: true,
        active: true,
        desktop: "mirror",
        syncEntities: [],
        granted: [],
      },
    ],
  });
}

beforeEach(() => {
  state.dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-mirror-"));
  state.loaded = new Map([["sample-bundle", { ...bundled }]]);
  state.enabled = new Set(["sample-bundle"]);
  state.install.mockReset();
  state.fetch.mockReset();
  state.loadBundled.mockReset();
  state.syncedOnlyKeys = new Set();
  state.grants = [];
  state.deviceOff = new Set();
  // The package is the plugin that was asked for, unless a test says not.
  state.manifest.mockReset();
  state.manifest.mockImplementation(() => {
    const url = String(state.fetch.mock.calls.at(-1)?.[1] ?? "");
    return { id: decodeURIComponent(url.split("/")[4] ?? "") };
  });
  vi.mocked(sendCoreAlert).mockClear();
  state.loadBundled.mockImplementation(async (id: string) => {
    const plugin = { ...bundled, id };
    state.loaded.set(id, plugin);
    return plugin;
  });
});

/** The trust fields the loader records for a file this tier's chain signed. */
function chainSigned(tier: ChainTier) {
  const root = makeRoot();
  const online = makeOnlineKey();
  setTrustRootsForTests(
    tier === "official" ? rootsFor([root]) : rootsFor([], [root]),
  );
  const file = Buffer.from("plugin");
  const result = verifyAnyTrusted(
    file,
    crypto.createHash("sha256").update(file).digest("hex"),
    JSON.stringify(envelopeFor(file, online, makeCert(root, online, { tier }))),
  );
  if (result.ok === false) throw new Error(result.reason);
  return {
    signedBy: result.keyId,
    signedTier: result.tier,
    signedRoot: result.rootId,
  };
}

afterEach(() => {
  setTrustRootsForTests(null);
  fs.rmSync(state.dir, { recursive: true, force: true });
});

describe("mirrorPlugins", () => {
  it("trusts the server's custom registry keys before downloading", async () => {
    vi.mocked(remoteJson).mockResolvedValue({
      plugins: [],
      registryKeys: ["a-key"],
    });
    await mirrorPlugins({} as never);
    expect(state.syncedKeys).toHaveBeenCalledWith(["a-key"]);

    vi.mocked(remoteJson).mockResolvedValue({ plugins: [] });
    await mirrorPlugins({} as never);
    expect(state.syncedKeys).toHaveBeenLastCalledWith([]);
  });

  it("loads the exact official release for an unpacked server bundle", async () => {
    state.loaded.clear();
    state.enabled.clear();
    state.deviceOff.add("sample-bundle");
    const plugin = {
      ...bundled,
      source: "user",
      signedRoot: "official",
      signedBy: "key",
    };
    state.officialMirror.mockImplementation(async () => {
      state.loaded.set(plugin.id, plugin);
      return plugin;
    });
    vi.mocked(remoteJson).mockResolvedValue({
      plugins: [
        {
          id: plugin.id,
          version: "1.0.0",
          source: "bundled",
          artifact: false,
          enabled: true,
          desktop: "mirror",
          granted: [],
        },
      ],
    });
    await mirrorPlugins({} as never);
    expect(state.officialMirror).toHaveBeenCalledWith(plugin.id, "1.0.0");
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.enabled.has(plugin.id)).toBe(false);
  });

  it("skips a layout plugin an older server runs, without an update alert", async () => {
    state.loaded.clear();
    const retired = Object.assign(new Error("a layout"), {
      name: "RetiredLookError",
    });
    state.officialMirror.mockRejectedValue(retired);
    vi.mocked(remoteJson).mockResolvedValue({
      plugins: [
        {
          id: "old-layout",
          name: "Old Layout",
          version: "1.0.0",
          source: "bundled",
          artifact: false,
          enabled: true,
          desktop: "mirror",
          granted: [],
        },
      ],
    });
    await mirrorPlugins({} as never);
    await mirrorPlugins({} as never);
    expect(state.officialMirror).toHaveBeenCalledTimes(1);
    expect(sendCoreAlert).not.toHaveBeenCalled();
  });

  it("does not ask to update the app over a feature it dropped", async () => {
    state.loaded.clear();
    state.officialMirror.mockReset();
    state.officialMirror.mockRejectedValue(new Error("does not run here"));
    const dropped = (id: string, enabled: boolean) => ({
      id,
      name: id,
      version: "1.0.0",
      source: "bundled",
      artifact: false,
      enabled,
      desktop: "mirror",
      granted: [],
    });
    vi.mocked(remoteJson).mockResolvedValue({
      plugins: [dropped("dropped-on", true), dropped("dropped-off", false)],
    });

    await mirrorPlugins({} as never);

    expect(state.officialMirror).toHaveBeenCalledTimes(1);
    expect(state.officialMirror).toHaveBeenCalledWith("dropped-on", "1.0.0");
    expect(sendCoreAlert).not.toHaveBeenCalled();
  });

  it("keeps the installed copy when the download fails", async () => {
    serverHas("1.1.0");
    state.fetch.mockResolvedValue({ ok: false, status: 502 });

    await mirrorPlugins({} as never);

    expect(state.loaded.has("sample-bundle")).toBe(true);
    expect(state.enabled.has("sample-bundle")).toBe(true);
    expect(state.install).not.toHaveBeenCalled();
  });

  it("puts the shipped copy back when the new one fails to install", async () => {
    serverHas("1.1.0");
    state.fetch.mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(4),
      headers: new Headers(),
    });
    state.install.mockRejectedValue(new Error("signature check failed"));

    await mirrorPlugins({} as never);

    expect(state.loadBundled).toHaveBeenCalledWith("sample-bundle");
    expect(state.loaded.has("sample-bundle")).toBe(true);
    expect(state.enabled.has("sample-bundle")).toBe(true);
    expect(fs.existsSync(path.join(state.dir, "sample-bundle.tmxplug"))).toBe(
      false,
    );
  });

  it("restores an earlier update file when a newer one fails", async () => {
    serverHas("1.2.0");
    const file = path.join(state.dir, "sample-bundle.tmxplug");
    fs.writeFileSync(file, "old");
    state.fetch.mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(4),
      headers: new Headers(),
    });
    state.install
      .mockRejectedValueOnce(new Error("bad archive"))
      .mockImplementationOnce(async () => {
        const plugin = { ...bundled };
        state.loaded.set("sample-bundle", plugin);
        return plugin;
      });

    await mirrorPlugins({} as never);

    expect(fs.readFileSync(file, "utf8")).toBe("old");
    expect(state.install).toHaveBeenCalledTimes(2);
    expect(state.loaded.has("sample-bundle")).toBe(true);
    expect(state.enabled.has("sample-bundle")).toBe(true);
  });

  it("replaces an older shipped copy with a newer one the server installed itself", async () => {
    vi.mocked(remoteJson).mockResolvedValue({
      plugins: [
        {
          id: "sample-bundle",
          name: "Sample Bundle",
          version: "1.1.0",
          source: "user",
          artifact: true,
          enabled: true,
          active: true,
          desktop: "mirror",
          syncEntities: [],
          granted: [],
        },
      ],
    });
    state.fetch.mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(4),
      headers: new Headers(),
    });
    state.install.mockImplementation(async () => {
      const plugin = {
        id: "sample-bundle",
        source: "user",
        state: "active",
        manifest: { id: "sample-bundle", version: "1.1.0", capabilities: [] },
      };
      state.loaded.set("sample-bundle", plugin);
      return plugin;
    });

    await mirrorPlugins({} as never);

    expect(state.install).toHaveBeenCalledTimes(1);
  });

  describe("a user plugin the server has on", () => {
    function serverRunsSignedBy(
      keyId: string,
      enabled = true,
      version = keyId === "removed-key" ? "1.0.1" : "1.0.0",
    ) {
      state.loaded.set("extra", {
        id: "extra",
        source: "user",
        state: "loaded",
        signedBy: keyId,
        manifest: { id: "extra", version, capabilities: ["net"] },
      });
      vi.mocked(remoteJson).mockResolvedValue({
        plugins: [
          {
            id: "extra",
            name: "Extra",
            version,
            source: "user",
            artifact: true,
            enabled,
            active: enabled,
            desktop: "mirror",
            syncEntities: [],
            granted: ["net"],
          },
        ],
      });
    }

    it("turns it on when a key this desktop trusts signed it", async () => {
      serverRunsSignedBy("local-key");

      await mirrorPlugins({} as never);

      expect(state.enabled.has("extra")).toBe(true);
      expect(state.grants).toEqual(["net"]);
    });

    it.each(["server-key", "removed-key"])(
      "leaves it off for untrusted key %s",
      async (keyId) => {
        serverRunsSignedBy(keyId);
        state.syncedOnlyKeys.add("server-key");

        await mirrorPlugins({} as never);

        expect(state.enabled.has("extra")).toBe(false);
        expect(state.grants).toEqual([]);
        expect(sendCoreAlert).toHaveBeenCalledWith(
          expect.objectContaining({ category: "termix.sync.unsigned_plugin" }),
        );
      },
    );

    it("leaves the server in charge of one a trusted key signed", () => {
      serverRunsSignedBy("local-key");
      expect(isServerManaged("extra")).toBe(true);
    });

    it.each(["server-key", "removed-key"])(
      "lets this desktop's admin decide on one signed by %s",
      async (keyId) => {
        serverRunsSignedBy(keyId);
        state.syncedOnlyKeys.add("server-key");
        expect(isServerManaged("extra")).toBe(false);

        state.enabled.add("extra");
        await mirrorPlugins({} as never);
        expect(state.enabled.has("extra")).toBe(true);
      },
    );

    it("still switches an untrusted one off when the server does", async () => {
      serverRunsSignedBy("server-key", false);
      state.syncedOnlyKeys.add("server-key");
      state.enabled.add("extra");

      await mirrorPlugins({} as never);

      expect(state.enabled.has("extra")).toBe(false);
    });

    it.each([
      ["server-key", false],
      ["local-key", true],
    ])(
      "after an update signed by %s, keeps it on: %s",
      async (keyId, stays) => {
        serverRunsSignedBy(keyId, true, "2.0.0");
        state.syncedOnlyKeys.add("server-key");
        const reviewed = state.loaded.get("extra")!;
        state.loaded.set("extra", {
          ...reviewed,
          manifest: { id: "extra", version: "1.0.0", capabilities: ["net"] },
        });
        state.enabled.add("extra");
        state.fetch.mockResolvedValue({
          ok: true,
          arrayBuffer: async () => new ArrayBuffer(4),
          headers: new Headers(),
        });
        state.install.mockImplementation(async () => {
          const plugin = { ...reviewed };
          state.loaded.set("extra", plugin);
          return plugin;
        });

        await mirrorPlugins({} as never);

        expect(state.install).toHaveBeenCalled();
        expect(state.enabled.has("extra")).toBe(stays);
        expect(vi.mocked(sendCoreAlert).mock.calls.length > 0).toBe(!stays);
      },
    );
  });

  describe.each<ChainTier>(["official", "community"])(
    "a user plugin the %s chain signed",
    (tier) => {
      function installed(version: string, serverEnabled = true) {
        const plugin = {
          id: "extra",
          source: "user",
          state: "loaded",
          ...chainSigned(tier),
          manifest: { id: "extra", version, capabilities: ["net"] },
        };
        state.loaded.set("extra", plugin);
        vi.mocked(remoteJson).mockResolvedValue({
          plugins: [
            {
              id: "extra",
              name: "Extra",
              version: "2.0.0",
              source: "user",
              artifact: true,
              enabled: serverEnabled,
              active: serverEnabled,
              desktop: "mirror",
              syncEntities: [],
              granted: ["net", "undeclared"],
            },
          ],
        });
        return plugin;
      }

      it("stays on through an update", async () => {
        const plugin = installed("1.0.0");
        state.enabled.add("extra");
        state.fetch.mockResolvedValue({
          ok: true,
          arrayBuffer: async () => new ArrayBuffer(4),
          headers: new Headers(),
        });
        state.install.mockImplementation(async () => {
          const updated = {
            ...plugin,
            manifest: { ...plugin.manifest, version: "2.0.0" },
          };
          state.loaded.set("extra", updated);
          return updated;
        });
        const { setPluginEnabled } = await import("../../../plugins/index.js");
        vi.mocked(setPluginEnabled).mockClear();

        await mirrorPlugins({} as never);

        expect(state.install).toHaveBeenCalledOnce();
        expect(setPluginEnabled).not.toHaveBeenCalledWith("extra", false);
        expect(state.enabled.has("extra")).toBe(true);
        expect(sendCoreAlert).not.toHaveBeenCalled();
      });

      it("is turned back on with only the grants it declares", async () => {
        installed("2.0.0");

        await mirrorPlugins({} as never);

        expect(state.enabled.has("extra")).toBe(true);
        expect(state.grants).toEqual(["net"]);
      });

      it("follows the server when it is switched off there", async () => {
        installed("2.0.0", false);
        state.enabled.add("extra");

        await mirrorPlugins({} as never);

        expect(state.enabled.has("extra")).toBe(false);
      });

      it("is the server's to switch", () => {
        installed("2.0.0");
        expect(isServerManaged("extra")).toBe(true);
      });
    },
  );
});

it("server bundled label must not enable a synced-only user plugin", async () => {
  state.syncedOnlyKeys.add("server-key");
  state.loaded.set("extra", {
    id: "extra",
    source: "user",
    state: "loaded",
    signedBy: "server-key",
    manifest: { id: "extra", version: "1.0.0", capabilities: [] },
  });
  vi.mocked(remoteJson).mockResolvedValue({
    plugins: [
      {
        id: "extra",
        name: "Extra",
        version: "1.0.0",
        source: "bundled",
        artifact: true,
        enabled: true,
        active: true,
        desktop: "mirror",
        syncEntities: [],
        granted: [],
      },
    ],
  });
  await mirrorPlugins({} as never);
  expect(state.enabled.has("extra")).toBe(false);
});

it("remote bundled label cannot preserve approval across an untrusted update", async () => {
  const reviewed = {
    id: "extra",
    source: "user",
    state: "loaded",
    signedBy: "server-key",
    manifest: { id: "extra", version: "1.0.0", capabilities: [] },
  };
  state.loaded.set("extra", reviewed);
  state.syncedOnlyKeys.add("server-key");
  state.enabled.add("extra");
  vi.mocked(remoteJson).mockResolvedValue({
    plugins: [
      {
        id: "extra",
        name: "Extra",
        version: "2.0.0",
        source: "bundled",
        artifact: true,
        enabled: true,
        active: true,
        desktop: "mirror",
        syncEntities: [],
        granted: [],
      },
    ],
  });
  state.fetch.mockResolvedValue({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(4),
    headers: new Headers(),
  });
  state.install.mockImplementation(async () => {
    const plugin = {
      ...reviewed,
      manifest: { ...reviewed.manifest, version: "2.0.0" },
    };
    state.loaded.set("extra", plugin);
    return plugin;
  });
  await mirrorPlugins({} as never);
  expect(state.install).toHaveBeenCalledOnce();
  expect(state.enabled.has("extra")).toBe(false);
});

it("waits for an in-flight local plugin change before applying a remote update", async () => {
  const { serialized } = await import("../../../plugins/manage.js");
  let release!: () => void;
  let entered!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const localChange = serialized(async () => {
    entered();
    await barrier;
  });
  await ready;
  serverHas("1.1.0");
  state.fetch.mockResolvedValue({ ok: false, status: 502 });
  vi.mocked(remoteJson).mockClear();
  const syncing = mirrorPlugins({} as never);
  try {
    await vi.waitFor(() => expect(remoteJson).toHaveBeenCalled());
    expect(state.fetch).not.toHaveBeenCalled();
  } finally {
    release();
  }
  await localChange;
  await syncing;
  expect(state.fetch).toHaveBeenCalledOnce();
});

it("keeps a plugin turned off on this desktop off while the server runs it", async () => {
  serverHas("1.0.0");
  state.deviceOff.add("sample-bundle");

  await mirrorPlugins({} as never);
  expect(state.enabled.has("sample-bundle")).toBe(false);

  await mirrorPlugins({} as never);
  expect(state.enabled.has("sample-bundle")).toBe(false);

  state.deviceOff.clear();
  await mirrorPlugins({} as never);
  expect(state.enabled.has("sample-bundle")).toBe(true);
});
