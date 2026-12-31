import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { vi } from "vitest";
import type { SyncEngine } from "../../../features/sync/engine.js";
import type {
  PluginSyncHost,
  SyncLinkInfo,
  SyncRow,
} from "../../../plugins/sdk/backend.js";
import type { SyncHostExtras } from "../../../sync/host.js";
import { oldEncryptionKey } from "../../fixtures/old-database.js";
import { openWorld, TEST_USER } from "../../trash/trash-world.js";

/**
 * A server and its linked desktops in one process: the real store, trash, feed
 * and engine, with a database for each. The one thing made up is the network
 * between them.
 *
 * Source files load each other lazily, so a module graph per side would mix
 * them up. There is one graph, and the side a call runs on picks the database.
 */

type Host = PluginSyncHost & SyncHostExtras;
export type Raw = Record<string, unknown>;

const START = Date.parse("2027-01-04T12:00:00.000Z");
/** Small and seeded, so a failing run can be run again. */
export function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (below: number) => Math.floor(next() * below),
    chance: (odds: number) => next() < odds,
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)],
  };
}
export type Random = ReturnType<typeof random>;

const current = new AsyncLocalStorage<Side>();
const clock = { now: START };
export const advance = (ms: number) => {
  clock.now += ms;
};

export interface Side {
  name: string;
  desktop: boolean;
  /** How far this machine's clock is off. */
  clockOffset: number;
  sqlite: Database.Database;
  db: ReturnType<typeof drizzle>;
  run: <T>(work: () => Promise<T>) => Promise<T>;
  rows: (sql: string, ...args: unknown[]) => Raw[];
  exec: (sql: string, ...args: unknown[]) => void;
}

export interface Desktop extends Side {
  engine: SyncEngine;
  link: () => Promise<SyncLinkInfo | null>;
  sync: (full?: boolean) => Promise<void>;
  /** A new process: nothing the engine only had in memory is left. */
  restart: () => void;
  /** What the network does with the next requests. */
  network: Network;
  host: Host;
}

interface Network {
  /** Odds that a request never arrives, and that its answer is lost. */
  lost: number;
  answerLost: number;
  offline: boolean;
  requests: number;
  /** The answer of this request is lost, and the network with it. */
  breaksAt: number | null;
}

export interface Sides {
  server: Side;
  desktops: Desktop[];
  host: Host;
  modules: Awaited<ReturnType<typeof loadModules>>;
  /** What the server says it runs. */
  version: string;
  addDesktop: (name: string, options?: { empty?: boolean }) => Promise<Desktop>;
  /** A second local account on a desktop, linked to the same server login. */
  addAccount: (desktop: Desktop, userId: string) => Promise<Desktop>;
  /** Puts an older copy of the server's database back. */
  restoreServer: (copy: Buffer) => void;
  close: () => void;
}

class NetworkError extends Error {
  readonly kind = "offline";
}

function stubEnv(): void {
  vi.stubEnv("VERSION", "27.1.0");
  vi.stubEnv("DATABASE_KEY", "a".repeat(64));
  vi.stubEnv("DB_FILE_ENCRYPTION", "false");
  vi.stubEnv("ENCRYPTION_KEY", oldEncryptionKey("26.12.2"));
  vi.stubEnv("JWT_SECRET", "b".repeat(64));
  vi.stubEnv("LOG_LEVEL", "error");
}

async function startFeatures(): Promise<void> {
  const { startBuiltInFeature } = await import("../../../features/runtime.js");
  const { setLoadedPlugins } = await import("../../../plugins/loaded.js");
  const manifests = await Promise.all([
    import("../../../features/snippets/manifest.js"),
    import("../../../features/saved-workspaces/manifest.js"),
  ]);
  const loaded = manifests.map(({ manifest }) => ({
    id: manifest.id,
    manifest,
    state: "active",
  }));
  setLoadedPlugins({
    list: () => loaded,
    get: (id: string) => loaded.find((plugin) => plugin.id === id),
    reportError: async () => {},
  } as never);
  for (const { manifest } of manifests) await startBuiltInFeature(manifest);
}

/** The 26.12.2 fixture as this version leaves it, features included. */
async function upgradedDatabase(): Promise<Buffer> {
  const world = await openWorld();
  for (const id of ["snippets", "saved-workspaces"]) {
    world.sqlite
      .prepare(
        "INSERT OR IGNORE INTO plugins (id, name, version, manifest_json) VALUES (?, ?, '1.0.0', '{}')",
      )
      .run(id, id);
  }
  await startFeatures();
  const copy = world.sqlite.serialize();
  world.close();
  return copy;
}

async function loadModules() {
  const [
    host,
    engine,
    feed,
    push,
    trash,
    { resetSeq },
    registry,
    store,
    entities,
    factory,
    deleteHost,
    deleteCredential,
    deleteFolder,
    recompute,
    shares,
    dataCrypto,
    fieldCrypto,
    syncIdIndex,
  ] = await Promise.all([
    import("../../../sync/host.js"),
    import("../../../features/sync/engine.js"),
    import("../../../sync/server/feed.js"),
    import("../../../sync/server/push.js"),
    import("../../../trash/trash.js"),
    import("../../../sync/records.js"),
    import("../../../plugins/sync-registry.js"),
    import("../../../sync/store.js"),
    import("../../../sync/entities.js"),
    import("../../../database/repositories/factory.js"),
    import("../../../hosts/delete-host.js"),
    import("../../../hosts/delete-credential.js"),
    import("../../../hosts/delete-folder.js"),
    import("../../../hosts/defaults/recompute.js"),
    import("../../../rbac/host-share-grants.js"),
    import("../../../crypto/data-crypto.js"),
    import("../../../crypto/field-crypto.js"),
    import("../../../database/db/sync-id-index.js"),
  ]);
  return {
    host,
    engine,
    feed,
    push,
    trash,
    resetSeq,
    registry,
    store,
    entities,
    factory,
    deleteHost,
    deleteCredential,
    deleteFolder,
    recompute,
    shares,
    dataCrypto,
    fieldCrypto,
    syncIdIndex,
  };
}

/** Sync ids come from here too, so the same seed gives the same run. */
function seedUuids(rng: Random): () => void {
  const hex = (length: number) =>
    Array.from({ length }, () => rng.int(16).toString(16)).join("");
  const spy = vi
    .spyOn(crypto, "randomUUID")
    .mockImplementation(
      () => `${hex(8)}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}` as never,
    );
  syncBuiltinESMExports();
  return () => {
    spy.mockRestore();
    syncBuiltinESMExports();
  };
}

const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export async function openSides(seed: number): Promise<Sides> {
  const template = await upgradedDatabase();
  vi.resetModules();
  stubEnv();
  clock.now = START;
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  const rng = random(seed);
  const restoreUuids = seedUuids(rng);

  const active = (): Side => {
    const side = current.getStore();
    if (!side) throw new Error("A database was used outside of a side");
    return side;
  };
  vi.doMock("../../../database/db/connection.js", () => ({
    setDatabase: () => {},
    getDb: () => active().db,
    getSqlite: () => active().sqlite,
  }));

  const open = (copy: Buffer) => {
    const sqlite = new Database(copy);
    sqlite.exec("PRAGMA foreign_keys = ON");
    // SQLite reads the real clock on its own, and no two runs would be alike.
    sqlite.function("current_timestamp", () =>
      new Date().toISOString().slice(0, 19).replace("T", " "),
    );
    return { sqlite, db: drizzle({ client: sqlite }) };
  };
  const makeSide = (name: string, desktop: boolean, copy: Buffer): Side => {
    const side: Side = {
      name,
      desktop,
      clockOffset: 0,
      ...open(copy),
      run: (work) =>
        current.run(side, async () => {
          vi.stubEnv("ELECTRON_EMBEDDED", desktop ? "true" : "false");
          vi.setSystemTime(clock.now + side.clockOffset);
          return work();
        }),
      rows: (sql, ...args) => side.sqlite.prepare(sql).all(...args) as Raw[],
      exec: (sql, ...args) => {
        side.sqlite.prepare(sql).run(...args);
      },
    };
    return side;
  };

  const server = makeSide("server", false, template);
  const modules = await server.run(loadModules);
  const host = await server.run(async () => {
    const { runCoreBootMigrations } = await import("../../../boot.js");
    await runCoreBootMigrations();
    modules.entities.registerCoreSyncEntities();
    await startFeatures();
    return modules.host.createSyncHost() as Host;
  });

  /** What the server answers to one request of a linked desktop. */
  async function answer(pathname: string, body: unknown): Promise<unknown> {
    const url = new URL(pathname, "http://server");
    if (url.pathname === "/sync/v2/changes") {
      // The change watcher marks the user after every write.
      modules.feed.markUserChanged(TEST_USER);
      const page = await host.feed.changes(
        TEST_USER,
        Number(url.searchParams.get("cursor") ?? 0),
        Number(url.searchParams.get("limit") ?? 1000),
        url.searchParams.get("types")?.split(","),
      );
      const { records, ...rest } = page;
      const read = Number(url.searchParams.get("read") ?? 0);
      const from = Number(url.searchParams.get("cursor") ?? 0);
      return {
        ...rest,
        changes: records,
        restoredTo: await host.restoredTo(Math.max(from, read)),
      };
    }
    if (url.pathname === "/sync/v2/push") {
      const ops = await host.feed.parsePushOps(body);
      if (!ops) throw new Error("Invalid ops");
      return { results: await host.feed.applyPush(TEST_USER, ops) };
    }
    if (url.pathname === "/sync/v2/trash") {
      return host.trash.answer(TEST_USER, host.trash.parse(body) ?? []);
    }
    if (url.pathname === "/sync/v2/session/refresh") return { token: null };
    if (url.pathname === "/sync/v2/info") return { version: sides.version };
    throw new Error(`No answer for ${pathname}`);
  }

  async function addDesktop(
    name: string,
    { empty = true }: { empty?: boolean } = {},
  ): Promise<Desktop> {
    const side = makeSide(name, true, template);
    for (const { name: table } of side.rows(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    )) {
      const columns = side.rows(`PRAGMA table_info("${String(table)}")`);
      if (!columns.some((column) => column.name === "sync_id")) continue;
      if (!columns.some((column) => column.name === "user_id")) continue;
      if (table === "sync_records" || table === "sync_conflicts") continue;
      if (table === "trash_items") continue;
      for (const statement of modules.syncIdIndex.syncIdIndexStatements(
        String(table),
        true,
      )) {
        side.sqlite.exec(statement);
      }
      if (empty) side.exec(`DELETE FROM "${String(table)}"`);
    }
    return linkSide(side, TEST_USER);
  }

  async function linkSide(side: Side, userId: string): Promise<Desktop> {
    const network: Network = {
      lost: 0,
      answerLost: 0,
      offline: false,
      requests: 0,
      breaksAt: null,
    };
    const real = (await side.run(async () =>
      modules.host.createSyncHost(),
    )) as Host;
    const json = async (
      _link: unknown,
      pathname: string,
      request?: { body?: unknown },
    ) => {
      network.requests++;
      if (network.offline || rng.chance(network.lost)) {
        throw new NetworkError("The request was lost");
      }
      const body = copyOf(request?.body ?? {});
      const result = copyOf(
        await server.run(async () => {
          const out = await answer(pathname, body);
          // Host defaults are worked out after the answer.
          await modules.recompute.recompute({ hostIds: [] });
          return out;
        }),
      );
      // Back on this side's clock.
      vi.stubEnv("ELECTRON_EMBEDDED", "true");
      vi.setSystemTime(clock.now + side.clockOffset);
      if (network.requests === network.breaksAt) network.offline = true;
      if (network.offline || rng.chance(network.answerLost)) {
        throw new NetworkError("The answer was lost");
      }
      return result;
    };
    const linkedHost = {
      ...real,
      http: {
        ...real.http,
        json,
        fetch: () => new Promise(() => {}),
        isRemoteError: (error: unknown) => error instanceof NetworkError,
      },
      plugins: { ...real.plugins, mirror: async () => {} },
      desktop: { ...real.desktop, applyProxy: async () => {} },
    } as unknown as Host;
    await side.run(async () => {
      await real.links.create({
        userId,
        serverUrl: "http://server",
        sessionToken: "token",
      });
    });
    const makeEngine = () => {
      const engine = new modules.engine.SyncEngine(
        linkedHost,
        {
          get: () => linkedHost.links.get(userId),
          update: (patch) => linkedHost.links.update(patch, userId),
        },
        { warn: () => {} },
        async () => {},
      );
      // The test says when a pass runs.
      engine.request = () => {};
      return engine;
    };
    const desktop: Desktop = Object.assign(side, {
      engine: makeEngine(),
      network,
      host: linkedHost,
      link: () => side.run(() => linkedHost.links.get(userId)),
      sync: (full = false) => side.run(() => desktop.engine.syncNow({ full })),
      restart: () => {
        desktop.engine = makeEngine();
      },
    });
    sides.desktops.push(desktop);
    return desktop;
  }

  const sides: Sides = {
    server,
    desktops: [],
    host,
    modules,
    version: "27.1.0",
    addDesktop,
    addAccount: (desktop, userId) => linkSide({ ...desktop }, userId),
    restoreServer: (copy) => {
      server.sqlite.close();
      Object.assign(server, open(copy));
      modules.feed.resetFeed();
      modules.resetSeq();
    },
    close: () => {
      for (const side of [server, ...sides.desktops]) {
        if (side.sqlite.open) side.sqlite.close();
      }
      vi.doUnmock("../../../database/db/connection.js");
      vi.useRealTimers();
      vi.unstubAllEnvs();
      restoreUuids();
      vi.resetModules();
    },
  };
  return sides;
}

/** Every row the account syncs on one side, by kind and then sync id. */
export async function wireOf(
  sides: Sides,
  side: Side,
  userId = TEST_USER,
): Promise<Map<string, Map<string, SyncRow>>> {
  const { registry, store } = sides.modules;
  return side.run(async () => {
    const out = new Map<string, Map<string, SyncRow>>();
    const resolvers = store.createResolvers(userId);
    for (const entity of registry.listEntities()) {
      if (entity.readOnly) continue;
      const { rows, failed } = await store.loadWireRows(
        entity,
        userId,
        resolvers,
      );
      if (failed.size > 0) {
        throw new Error(`${side.name} cannot read ${entity.type}`);
      }
      out.set(
        entity.type,
        new Map([...rows].map(([syncId, row]) => [syncId, row.wire])),
      );
    }
    return out;
  });
}
