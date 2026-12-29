/**
 * A linked server can only update the plugin it names. A package with
 * another id is refused before it is installed, and a plugin whose saved row
 * says enabled loses that approval when an unvouched copy replaces it.
 */

import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  dir: "",
  loaded: new Map<string, Record<string, unknown>>(),
  enabled: new Set<string>(),
  install: vi.fn(),
  fetch: vi.fn(),
  loadBundled: vi.fn(),
  syncedKeys: vi.fn(async (_keys: unknown[]) => {}),
  syncedOnlyKeys: new Set<string>(),
  grants: [] as string[],
  manifest: vi.fn(),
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

const { mirrorPlugins } = await import("../../../sync/client/plugins.js");
const { remoteJson } = await import("../../../sync/client/http.js");
const { sendCoreAlert } = await import("../../../notify/core-notify.js");

beforeEach(() => {
  state.dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-mirror-"));
  state.loaded = new Map();
  state.enabled = new Set();
  state.install.mockReset();
  state.fetch.mockReset();
  state.loadBundled.mockReset();
  state.syncedOnlyKeys = new Set();
  state.grants = [];
  // The package is the plugin that was asked for, unless a test says not.
  state.manifest.mockReset();
  state.manifest.mockImplementation(() => {
    const url = String(state.fetch.mock.calls.at(-1)?.[1] ?? "");
    return { id: decodeURIComponent(url.split("/")[4] ?? "") };
  });
  vi.mocked(sendCoreAlert).mockClear();
  state.loadBundled.mockImplementation(async (id: string) => {
    const plugin = { id, source: "bundled", state: "active", manifest: { id } };
    state.loaded.set(id, plugin);
    return plugin;
  });
});

afterEach(() => {
  fs.rmSync(state.dir, { recursive: true, force: true });
});

function serverHasUserPlugin(id: string) {
  vi.mocked(remoteJson).mockResolvedValue({
    plugins: [
      {
        id,
        name: id,
        version: "1.0.0",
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
}

const trustedOther = {
  id: "trusted-other",
  source: "user",
  state: "loaded",
  signedBy: "local-key",
  manifest: { id: "trusted-other", version: "1.0.0", capabilities: [] },
};

describe("GHSA-93f4-76m9-4j4m", () => {
  it("refuses a package whose id is not the one asked for", async () => {
    serverHasUserPlugin("unsigned");
    state.manifest.mockReturnValue({ id: "trusted-other" });
    state.install.mockImplementation(async () => {
      state.loaded.set("trusted-other", { ...trustedOther });
      return { ...trustedOther };
    });
    await mirrorPlugins({} as never).catch(() => {});
    expect(state.install).not.toHaveBeenCalled();
    expect(state.enabled.has("unsigned")).toBe(false);
  });

  it("refuses an install that turned out to be another plugin", async () => {
    serverHasUserPlugin("unsigned");
    state.install.mockImplementation(async () => {
      state.loaded.set("trusted-other", { ...trustedOther });
      return { ...trustedOther };
    });
    await mirrorPlugins({} as never).catch(() => {});
    expect(state.enabled.has("unsigned")).toBe(false);
    expect(state.loaded.has("trusted-other")).toBe(false);
  });

  it("drops approval saved for a plugin whose code is not loaded", async () => {
    serverHasUserPlugin("unsigned");
    state.enabled.add("unsigned");
    state.install.mockImplementation(async () => {
      const plugin = {
        id: "unsigned",
        source: "user",
        state: "loaded",
        manifest: { id: "unsigned", version: "1.0.0", capabilities: [] },
      };
      state.loaded.set("unsigned", plugin);
      return plugin;
    });
    await mirrorPlugins({} as never).catch(() => {});
    expect(state.install).toHaveBeenCalledOnce();
    expect(state.enabled.has("unsigned")).toBe(false);
  });
});
