import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALICE,
  openWorld,
  TEST_USER,
  type World,
} from "../trash/trash-world.js";
import type { RemoteChange } from "../../features/sync/engine-parts.js";

/**
 * Snippets reach a linked desktop. The server and the desktop both start from
 * a database 26.12.2 made.
 */

const SHARED_ID = "b7a5fa3a-4f4e-4349-87c9-a7b1c222c3e6";
const OWN = [
  "Deploy with token",
  "Disk usage",
  "Restart nginx",
  "Tail app log",
];
let world: World | null = null;

afterEach(() => {
  world?.close();
  world = null;
});

async function start(): Promise<World> {
  world = await openWorld();
  const { manifest } = await import("../../features/snippets/manifest.js");
  const { startBuiltInFeature } = await import("../../features/runtime.js");
  await startBuiltInFeature(manifest);
  return world;
}

/** What an upgraded server sends the account. */
async function serverFeed(userId: string) {
  const { sqlite } = await start();
  sqlite
    .prepare(
      `INSERT INTO p_snippets_snippet_access (snippet_id, user_id, granted_by)
       SELECT id, ?, user_id FROM p_snippets_snippets WHERE sync_id = ?`,
    )
    .run(ALICE, SHARED_ID);
  const { createSyncHost } = await import("../../sync/host.js");
  const page = await createSyncHost().feed.changes(userId, 0, 1000);
  world?.close();
  world = null;
  return page;
}

type Feed = Awaited<ReturnType<typeof serverFeed>>;

/** Syncs an account of an upgraded desktop with that feed. */
async function syncDesktop(userId: string, feed: Feed, linkedBefore: boolean) {
  const { sqlite, rows } = await start();
  sqlite.exec(
    "DELETE FROM p_snippets_snippets; DELETE FROM p_snippets_snippet_folders;",
  );
  const { createSyncHost } = await import("../../sync/host.js");
  const { EngineManager } = await import("../../features/sync/engines.js");
  const real = createSyncHost();
  const pushed: unknown[] = [];
  const json = async (_link: unknown, pathname: string, request?: any) => {
    const url = new URL(pathname, "http://server");
    if (url.pathname === "/sync/v2/changes") {
      const types = url.searchParams.get("types")?.split(",");
      const cursor = Number(url.searchParams.get("cursor"));
      const changes: RemoteChange[] = feed.records.filter(
        (r) => r.seq > cursor && (!types || types.includes(r.entityType)),
      );
      return { ...feed, records: undefined, changes, hasMore: false };
    }
    if (url.pathname === "/sync/v2/push") {
      pushed.push(...request.body.ops);
      return { results: [] };
    }
    return {};
  };
  const host = {
    ...real,
    http: {
      ...real.http,
      json,
      fetch: () => new Promise(() => {}),
    },
    plugins: { ...real.plugins, mirror: async () => {} },
    desktop: { ...real.desktop, applyProxy: async () => {} },
  } as unknown as typeof real;
  await real.links.create({
    userId,
    serverUrl: "http://server",
    sessionToken: "token",
  });
  if (linkedBefore) {
    // Linked on 26.12.2: it knew two kinds of snippet data and had read all.
    await real.links.update(
      { knownTypes: ["snippetFolders", "snippets"], cursor: 0 },
      userId,
    );
  }
  const manager = new EngineManager(host, { warn: vi.fn(), error: vi.fn() });
  const engine = manager.engineFor(userId);
  await engine.syncNow();
  const link = await real.links.get(userId);
  manager.stopAll();
  return {
    link,
    pushed,
    failed: [...engine.state.failedTypes],
    snippets: rows(
      "SELECT name, folder, shared_source FROM p_snippets_snippets WHERE user_id = ? ORDER BY name",
      userId,
    ),
    folders: rows(
      "SELECT name FROM p_snippets_snippet_folders WHERE user_id = ?",
      userId,
    ),
  };
}

describe.each([
  ["linked on 26.12.2 and upgraded", true],
  ["linked fresh", false],
])("a desktop %s", (_name, linkedBefore) => {
  it("gets the account's snippets and folders", async () => {
    const feed = await serverFeed(TEST_USER);
    const desktop = await syncDesktop(TEST_USER, feed, linkedBefore);
    expect(desktop.link).toMatchObject({ status: "idle", lastError: null });
    expect(desktop.snippets.map((row) => row.name)).toEqual(OWN);
    expect(desktop.folders).toEqual([{ name: "Deploy" }]);
    expect(desktop.failed).toEqual([]);
  }, 60_000);

  it("gets what others share, and never sends it back", async () => {
    const feed = await serverFeed(ALICE);
    const desktop = await syncDesktop(ALICE, feed, linkedBefore);
    expect(desktop.snippets).toEqual([
      {
        name: "Tail app log",
        folder: "Deploy",
        shared_source: expect.stringContaining('"owner":"test"'),
      },
    ]);
    expect(JSON.stringify(desktop.pushed)).not.toContain("Tail app log");
  }, 60_000);
});
