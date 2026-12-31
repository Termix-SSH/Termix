/**
 * Taking over an old official plugin: the listing, Switch, Switch back and
 * every refusal, against a real PluginLoader. The database and the registry
 * are faked like in manage.test.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as tar from "tar";
import { createFixturePlugin } from "./fixture-plugin.js";
import type { LoadedPlugin } from "../../plugins/loaded.js";
import { setTrustRootsForTests } from "../../plugins/trust.js";
import {
  clearRevocationLists,
  setRevocationList,
} from "../../plugins/revocation-state.js";
import {
  makeCert,
  makeOnlineKey,
  makeRoot,
  rootsFor,
} from "../fixtures/trust-chain.js";
import { signedAdoption } from "../fixtures/adoption.js";

interface Row {
  id: string;
  name: string;
  version: string;
  tier: string;
  source: string;
  state: string;
  lastError: string | null;
  registryId: string | null;
  autoUpdate: boolean;
  pinnedVersion: string | null;
  manifestJson: string;
}

const db = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(),
  settings: new Map<string, string>(),
  grants: [] as Array<{ pluginId: string; capability: string }>,
  /** Plugins whose saved frame registrations were dropped, in order. */
  forgotFrames: [] as string[],
  migrations: [] as Array<{
    pluginId: string;
    migrationId: string;
    checksum: string;
  }>,
}));

const registry = vi.hoisted(() => ({
  index: { registry: "official", name: "", plugins: [] as unknown[] },
  /** Indexes of the other registries, by id. Missing means unreachable. */
  others: {} as Record<string, Record<string, unknown>>,
  download: vi.fn(),
}));

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentPluginRepository: () => ({
    listAll: async () => [...db.rows.values()],
    findById: async (id: string) => db.rows.get(id) ?? null,
    create: async (input: Record<string, unknown>) => {
      const row = {
        registryId: null,
        lastError: null,
        autoUpdate: false,
        pinnedVersion: null,
        ...input,
      };
      db.rows.set(input.id as string, row);
      return row;
    },
    update: async (id: string, input: Record<string, unknown>) => {
      const row = db.rows.get(id);
      if (!row) return null;
      for (const [key, value] of Object.entries(input)) {
        if (value !== undefined) row[key] = value;
      }
      return row;
    },
    delete: async (id: string) => db.rows.delete(id),
  }),
  createCurrentSettingsRepository: () => ({
    get: async (key: string) => db.settings.get(key) ?? null,
    set: async (key: string, value: string) => void db.settings.set(key, value),
  }),
  createCurrentPluginPermissionGrantRepository: () => ({
    listByPlugin: async (id: string) =>
      db.grants.filter((g) => g.pluginId === id),
    grant: async (input: { pluginId: string; capability: string }) =>
      void db.grants.push(input),
  }),
  createCurrentPluginMigrationRepository: () => ({
    listByPlugin: async (id: string) =>
      db.migrations.filter((row) => row.pluginId === id),
  }),
  createCurrentFrameRegistrationRepository: () => ({
    deleteByPluginId: async (id: string) => {
      db.forgotFrames.push(id);
      return 1;
    },
  }),
  createCurrentPluginStorageRepository: () => ({
    get: async () => null,
    set: async () => {},
    delete: async () => false,
    listKeys: async () => [],
    countKeys: async () => 0,
  }),
}));

const desktopLink = vi.hoisted(() => ({ linked: false }));

vi.mock("../../sync/client/link-store.js", () => ({
  getLink: async () => (desktopLink.linked ? { serverUrl: "https://s" } : null),
}));

vi.mock("../../plugins/data.js", () => ({
  migratePlugin: async () => [],
  removePluginData: async () => ({ tables: [], kvKeys: 0, migrations: 0 }),
  describePluginTables: async () => [],
  registerTable: () => ({}),
  forgetTables: () => {},
}));

vi.mock("../../plugins/permissions.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../plugins/permissions.js")>()),
}));

vi.mock("../../plugins/registry-index.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../plugins/registry-index.js")>();
  return {
    ...actual,
    fetchRegistryIndex: async (source?: { id: string }) => {
      if (!source || source.id === "official") {
        return actual.parseRegistryIndex(registry.index);
      }
      const other = registry.others[source.id];
      if (!other) throw new Error(`${source.id} is offline`);
      return actual.parseRegistryIndex(other);
    },
    downloadRelease: registry.download,
  };
});

vi.mock("../../plugins/runtime.js", async () => {
  const { PluginLoader } = await import("../../plugins/loader.js");
  const loader = new PluginLoader();
  return { getPluginRuntime: () => ({ loader }) };
});

vi.mock("../../plugins/activation.js", async () => {
  const { getPluginRuntime } = await import("../../plugins/runtime.js");
  const { loader } = getPluginRuntime();
  const seed = async (plugins: LoadedPlugin[]) => {
    for (const plugin of plugins) {
      if (db.rows.has(plugin.id)) {
        Object.assign(db.rows.get(plugin.id)!, {
          version: plugin.manifest.version,
          manifestJson: JSON.stringify(plugin.manifest),
        });
        continue;
      }
      db.rows.set(plugin.id, {
        id: plugin.id,
        name: plugin.manifest.name,
        version: plugin.manifest.version,
        tier: plugin.source === "bundled" ? "bundled" : "community",
        source: plugin.source,
        state: plugin.source === "bundled" ? "enabled" : "disabled",
        lastError: null,
        registryId: null,
        autoUpdate: false,
        pinnedVersion: null,
        manifestJson: JSON.stringify(plugin.manifest),
      } satisfies Row);
    }
  };
  return {
    activatePlugin: (id: string) => loader.activate(id),
    deactivatePlugin: (id: string) => loader.deactivate(id),
    registerLoadedPlugins: seed,
    unloadPlugin: async (id: string) => {
      if (!loader.get(id)) return;
      await loader.deactivate(id);
      loader.forget(id);
    },
  };
});

const { getPluginRuntime } = await import("../../plugins/runtime.js");
const manage = await import("../../plugins/manage.js");

const roots: string[] = [];
let bundled: string;
let data: string;

function tempRoot(prefix: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  roots.push(root);
  return root;
}

const DEFAULT_CAPS = ["hosts:read", "kv:own"];

function registryEntry(
  id: string,
  versions: Array<{ version: string; capabilities?: string[] }>,
  prereleases: Array<{ version: string; capabilities?: string[] }> = [],
) {
  const toEntry = (v: { version: string; capabilities?: string[] }) => ({
    version: v.version,
    api: "2",
    url: `https://example.com/${id}-${v.version}.tmxplug`,
    sha256: "a".repeat(64),
    signature: "sig",
    size: 1,
    capabilities: v.capabilities ?? ["hosts:read", "kv:own"],
  });
  return {
    id,
    name: id,
    versions: versions.map(toEntry),
    prereleases: prereleases.map(toEntry),
  };
}

/** A .tmxplug of a fixture plugin, standing in for a verified download. */
async function stageArtifact(
  id: string,
  manifestOverrides: Record<string, unknown> = {},
) {
  const build = tempRoot("termix-build-");
  createFixturePlugin({ id, root: build, manifestOverrides });
  const staging = path.join(data, "plugins", ".downloads");
  fs.mkdirSync(staging, { recursive: true });
  const file = path.join(staging, `${id}-staged.tmxplug`);
  await tar.c({ gzip: true, file, cwd: path.join(build, id) }, ["."]);
  return {
    file,
    signatureFile: `${file}.sig`,
    provenanceFile: `${file}.provenance.json`,
  };
}

async function boot() {
  const { loader } = getPluginRuntime();
  await manage.applyStoredPluginChoices(loader);
  const loaded = await loader.loadAll();
  const { registerLoadedPlugins } = await import("../../plugins/activation.js");
  await registerLoadedPlugins(loaded);
  for (const plugin of loaded) {
    if (db.rows.get(plugin.id)?.state === "enabled") {
      await loader.activate(plugin.id);
    }
  }
  return loader;
}

beforeEach(() => {
  bundled = tempRoot("termix-bundled-");
  data = tempRoot("termix-data-");
  process.env.TERMIX_BUNDLED_PLUGINS_DIR = bundled;
  process.env.DATA_DIR = data;
  db.rows.clear();
  db.settings.clear();
  db.grants.length = 0;
  db.forgotFrames.length = 0;
  db.migrations.length = 0;
  setTrustRootsForTests(rootsFor([root]));
  clearRevocationLists();
  registry.index.plugins = [];
  registry.others = {};
  registry.download.mockReset();
  desktopLink.linked = false;
});

afterEach(async () => {
  const { loader } = getPluginRuntime();
  await loader.shutdown();
  for (const plugin of loader.list()) loader.forget(plugin.id);
  delete process.env.TERMIX_BUNDLED_PLUGINS_DIR;
  delete process.env.DATA_DIR;
  delete process.env.ELECTRON_EMBEDDED;
  setTrustRootsForTests(null);
  clearRevocationLists();
  while (roots.length) {
    fs.rmSync(roots.pop()!, { recursive: true, force: true });
  }
});

const root = makeRoot();
const online = makeOnlineKey();
const cert = makeCert(root, online);
const REPO = "https://github.com/someone/Plugin-Neat";
const CLAIM = { registry: "community", repo: REPO, developer: "someone" };
const INIT_SQL = "CREATE TABLE p_neat_items (id INTEGER PRIMARY KEY);";

/** A .tmxplug with migrations, standing in for a verified download. */
async function stageWithMigrations(
  version: string,
  migrations: Record<string, string>,
  capabilities = DEFAULT_CAPS,
) {
  const staged = await stageArtifact("neat", { version, capabilities });
  const build = tempRoot("termix-build-");
  const dir = path.join(build, "neat");
  await tar.x({
    file: staged.file,
    cwd: fs.mkdirSync(dir, { recursive: true })!,
  });
  const folder = path.join(dir, "migrations", "sqlite");
  fs.mkdirSync(folder, { recursive: true });
  for (const [id, sql] of Object.entries(migrations)) {
    fs.writeFileSync(path.join(folder, `${id}.sql`), sql);
  }
  await tar.c({ gzip: true, file: staged.file, cwd: dir }, ["."]);
  return staged;
}

function officialNeat(extra: Record<string, unknown> = {}) {
  return {
    ...registryEntry("neat", [{ version: "1.0.0" }]),
    repository: "https://github.com/Termix-SSH/Plugin-Neat",
    status: "unmaintained",
    ...extra,
  };
}

function communityNeat(
  versions = [
    { version: "2.0.0", capabilities: [...DEFAULT_CAPS, "hosts:write"] },
  ],
  repository = REPO,
) {
  return {
    registry: "community",
    name: "Community",
    plugins: [{ ...registryEntry("neat", versions), repository }],
  };
}

function adopt(claim = CLAIM, signedFor = claim): void {
  (registry.index as Record<string, unknown>).certs = [cert];
  registry.index.plugins = [
    officialNeat({
      adoptedBy: signedAdoption("neat", claim, online, cert, signedFor),
    }),
  ];
}

function turnOnCommunity(): void {
  db.settings.set(
    "plugin_registries",
    JSON.stringify({ community: { enabled: true }, custom: [] }),
  );
}

/** neat 1.0.0 from the official registry, with its first migration run. */
async function installOfficial() {
  registry.download.mockImplementationOnce(() =>
    stageWithMigrations("1.0.0", { "0001_init": INIT_SQL }),
  );
  const loader = await boot();
  await manage.installPlugin("neat", {
    userId: "admin",
    capabilities: DEFAULT_CAPS,
  });
  db.migrations.push({
    pluginId: "neat",
    migrationId: "0001_init",
    checksum: migrationChecksum(INIT_SQL),
  });
  return loader;
}

const { checksum: migrationChecksum } =
  await import("../../plugins/migrations.js");

describe("listing old official plugins", () => {
  it("reads today's index, with no status, as no longer maintained", async () => {
    registry.index.plugins = [registryEntry("neat", [{ version: "1.0.0" }])];
    await boot();
    const [item] = (await manage.listRegistry()).plugins;
    expect(item).toMatchObject({
      id: "neat",
      maintained: false,
      adoption: null,
    });
  });

  it("shows a signed hand off with the new maintainer's version", async () => {
    adopt();
    registry.index.plugins[0] = {
      ...(registry.index.plugins[0] as object),
      notice: "Read me",
    };
    registry.others.community = communityNeat();
    await boot();
    const listing = await manage.listRegistry();
    expect(listing.plugins.map((p) => p.id)).toEqual(["neat"]);
    expect(listing.plugins[0]).toMatchObject({
      registryId: "official",
      maintained: false,
      notice: "Read me",
      adoption: {
        registryId: "community",
        repository: REPO,
        developer: "someone",
        version: "2.0.0",
        active: false,
      },
    });
  });

  it("hides the hand off when the community copy was revoked", async () => {
    adopt();
    registry.others.community = communityNeat();
    setRevocationList("community", {
      type: "termix-revocations",
      tier: "community",
      version: 1,
      issued: "2026-12-01T00:00:00Z",
      keys: [],
      plugins: [{ id: "neat" }],
      versions: [],
    });
    await boot();
    expect((await manage.listRegistry()).plugins[0].adoption).toBeNull();
  });
});

describe("switching to the new maintainer and back", () => {
  it("moves the update source, keeps data and grants, and can go back", async () => {
    adopt();
    registry.others.community = communityNeat();
    const loader = await installOfficial();
    expect(db.rows.get("neat")).toMatchObject({ registryId: "official" });

    await expect(
      manage.switchPluginRegistry("neat", {
        registryId: "community",
        userId: "admin",
      }),
    ).rejects.toMatchObject({ code: "REGISTRY_OFF" });

    turnOnCommunity();
    await expect(
      manage.switchPluginRegistry("neat", {
        registryId: "community",
        userId: "admin",
      }),
    ).rejects.toMatchObject({
      code: "CAPABILITIES_ADDED",
      details: { capabilities: ["hosts:write"] },
    });
    expect(registry.download).toHaveBeenCalledTimes(1);

    registry.download.mockImplementationOnce(() =>
      stageWithMigrations(
        "2.0.0",
        {
          "0001_init": INIT_SQL,
          "0002_more": "ALTER TABLE p_neat_items ADD x TEXT;",
        },
        [...DEFAULT_CAPS, "hosts:write"],
      ),
    );
    const result = await manage.switchPluginRegistry("neat", {
      registryId: "community",
      userId: "admin",
      acceptCapabilities: true,
      capabilities: ["hosts:write"],
    });
    expect(result).toMatchObject({ version: "2.0.0", state: "active" });
    expect(registry.download.mock.calls[1][2]).toMatchObject({
      id: "community",
    });
    expect(loader.get("neat")?.manifest.version).toBe("2.0.0");
    expect(db.rows.get("neat")).toMatchObject({
      registryId: "community",
      tier: "community",
      pinnedVersion: null,
    });
    expect(
      db.grants.filter((g) => g.pluginId === "neat").map((g) => g.capability),
    ).toEqual(["hosts:read", "kv:own", "hosts:write"]);
    expect((await manage.listRegistry()).plugins[0]).toMatchObject({
      registryId: "community",
      maintained: true,
      adoption: { active: true },
    });

    // Updates now come from the community registry.
    registry.others.community = communityNeat([
      { version: "2.0.0", capabilities: [...DEFAULT_CAPS, "hosts:write"] },
      { version: "2.1.0", capabilities: [...DEFAULT_CAPS, "hosts:write"] },
    ]);
    registry.download.mockImplementationOnce(() =>
      stageWithMigrations("2.1.0", { "0001_init": INIT_SQL }, [
        ...DEFAULT_CAPS,
        "hosts:write",
      ]),
    );
    await manage.updatePlugin("neat", { userId: "admin" });
    expect(registry.download.mock.calls[2][2]).toMatchObject({
      id: "community",
    });

    // Back is fine while their data changes are ones the official copy knows.
    registry.download.mockImplementationOnce(() =>
      stageWithMigrations("1.0.0", { "0001_init": INIT_SQL }),
    );
    const back = await manage.switchPluginRegistry("neat", {
      registryId: "official",
      userId: "admin",
    });
    expect(back.version).toBe("1.0.0");
    expect(db.rows.get("neat")).toMatchObject({
      registryId: "official",
      tier: "official",
    });
  }, 30_000);

  it("refuses going back when their version ran a newer migration", async () => {
    adopt();
    turnOnCommunity();
    registry.others.community = communityNeat([{ version: "2.0.0" }]);
    const loader = await installOfficial();
    registry.download.mockImplementationOnce(() =>
      stageWithMigrations("2.0.0", {
        "0001_init": INIT_SQL,
        "0002_more": "SELECT 1;",
      }),
    );
    await manage.switchPluginRegistry("neat", {
      registryId: "community",
      userId: "admin",
    });
    db.migrations.push({
      pluginId: "neat",
      migrationId: "0002_more",
      checksum: "x",
    });

    registry.download.mockImplementationOnce(() =>
      stageWithMigrations("1.0.0", { "0001_init": INIT_SQL }),
    );
    await expect(
      manage.switchPluginRegistry("neat", {
        registryId: "official",
        userId: "admin",
      }),
    ).rejects.toMatchObject({
      code: "NEWER_DATA",
      details: { migrations: ["0002_more"] },
    });
    expect(loader.get("neat")?.manifest.version).toBe("2.0.0");
    expect(loader.get("neat")?.state).toBe("active");
    expect(db.rows.get("neat")).toMatchObject({ registryId: "community" });
  }, 30_000);

  it("refuses a copy whose first migration was edited", async () => {
    adopt();
    turnOnCommunity();
    registry.others.community = communityNeat([{ version: "2.0.0" }]);
    await installOfficial();
    registry.download.mockImplementationOnce(() =>
      stageWithMigrations("2.0.0", { "0001_init": "DROP TABLE p_neat_items;" }),
    );
    await expect(
      manage.switchPluginRegistry("neat", {
        registryId: "community",
        userId: "admin",
      }),
    ).rejects.toMatchObject({ code: "NEWER_DATA" });
    expect(db.rows.get("neat")).toMatchObject({ registryId: "official" });
  }, 30_000);
});

describe("refused takeovers", () => {
  async function tryCommunity() {
    turnOnCommunity();
    if (!registry.others.community)
      registry.others.community = communityNeat([{ version: "2.0.0" }]);
    await installOfficial();
    return manage.switchPluginRegistry("neat", {
      registryId: "community",
      userId: "admin",
    });
  }

  it("refuses without a hand off", async () => {
    registry.index.plugins = [officialNeat()];
    await expect(tryCommunity()).rejects.toMatchObject({ code: "NOT_ADOPTED" });
  }, 20_000);

  it("refuses an unsigned hand off", async () => {
    registry.index.plugins = [
      officialNeat({ adoptedBy: { ...CLAIM, signatures: [] } }),
    ];
    await expect(tryCommunity()).rejects.toMatchObject({ code: "NOT_ADOPTED" });
  }, 20_000);

  it("refuses a hand off signed for another plugin", async () => {
    adopt(CLAIM, { ...CLAIM, id: "other" } as typeof CLAIM);
    await expect(tryCommunity()).rejects.toMatchObject({ code: "NOT_ADOPTED" });
  }, 20_000);

  it("refuses when the official entry is still maintained", async () => {
    adopt();
    (registry.index.plugins[0] as Record<string, unknown>).status =
      "maintained";
    await expect(tryCommunity()).rejects.toMatchObject({ code: "NOT_ADOPTED" });
  }, 20_000);

  it("refuses a community copy from another repo", async () => {
    adopt();
    registry.others.community = communityNeat(
      [{ version: "2.0.0" }],
      "https://github.com/thief/Plugin-Neat",
    );
    await expect(tryCommunity()).rejects.toMatchObject({ code: "RESERVED_ID" });
  }, 20_000);

  it("refuses a revoked community copy", async () => {
    adopt();
    setRevocationList("community", {
      type: "termix-revocations",
      tier: "community",
      version: 1,
      issued: "2026-12-01T00:00:00Z",
      keys: [],
      plugins: [],
      versions: [{ id: "neat", version: "2.0.0", reason: "bad build" }],
    });
    await expect(tryCommunity()).rejects.toMatchObject({ code: "REVOKED" });
  }, 20_000);

  it("refuses switching to where it already comes from", async () => {
    adopt();
    await installOfficial();
    await expect(
      manage.switchPluginRegistry("neat", {
        registryId: "official",
        userId: "admin",
      }),
    ).rejects.toMatchObject({ code: "SAME_REGISTRY" });
  }, 20_000);
});
