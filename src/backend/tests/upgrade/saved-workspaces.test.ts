import { afterEach, describe, expect, it, vi } from "vitest";
import { openWorld, type World } from "../trash/trash-world.js";
import type { RemoteChange } from "../../features/sync/engine-parts.js";

/**
 * What the old Workspaces plugin saved comes over once, from a database
 * 26.12.2 made, and saved workspaces sync with a linked desktop.
 */

const TABLE = "p_saved_workspaces_workspaces";
const OLD_SYNC_ID = "1f77681d-4646-438b-91bf-5d5c69554363";
let world: World | null = null;

function closeWorld() {
  world?.close();
  world = null;
}
afterEach(closeWorld);

async function startFeature() {
  const { manifest } =
    await import("../../features/saved-workspaces/manifest.js");
  const { startBuiltInFeature } = await import("../../features/runtime.js");
  return startBuiltInFeature(manifest);
}

let feature: Awaited<ReturnType<typeof startFeature>>;

async function start(): Promise<World> {
  world = await openWorld();
  // The loader writes this row before it starts a feature.
  world.sqlite.exec(
    "INSERT INTO plugins (id, name, version, manifest_json) VALUES ('saved-workspaces', 'Saved Workspaces', '1.0.0', '{}')",
  );
  feature = await startFeature();
  return world;
}

const oldRow = (rows: World["rows"]) =>
  rows("SELECT * FROM p_workspaces_workspaces WHERE kind = 'manual'")[0];

describe("the old plugin's workspaces", () => {
  it("come over once with their sync id, and the old table stays", async () => {
    const { rows, sqlite } = await start();
    const old = oldRow(rows);
    const [copied, ...rest] = rows(`SELECT * FROM ${TABLE}`);
    expect(rest).toEqual([]);
    expect(copied).toMatchObject({
      user_id: old.user_id,
      name: "Prod triage",
      sync_id: OLD_SYNC_ID,
    });
    const before = JSON.parse(old.payload as string);
    const after = JSON.parse(copied.payload as string);
    expect(after.tabs.map((tab: { type: string }) => tab.type)).toEqual(
      before.tabs.map((tab: { type: string }) => tab.type),
    );

    // Deleted here, it does not come back at the next start.
    sqlite.exec(`DELETE FROM ${TABLE}`);
    const { disposePluginHandle } = await import("../../plugins/ctx.js");
    await disposePluginHandle(feature, "saved-workspaces");
    await startFeature();
    expect(rows(`SELECT * FROM ${TABLE}`)).toEqual([]);
    expect(oldRow(rows)).toEqual(old);
  }, 60_000);
});

describe("sync with a linked desktop", () => {
  it("brings a workspace over and sends a change back", async () => {
    const server = await start();
    const userId = oldRow(server.rows).user_id as string;
    server.sqlite
      .prepare(
        `INSERT INTO ${TABLE} (user_id, name, payload, sync_id) VALUES (?, 'Morning', ?, 'sync-morning')`,
      )
      .run(
        userId,
        JSON.stringify({
          version: 2,
          tabs: [{ slotId: "a", type: "terminal", hostSyncId: "h" }],
          activeSlotId: "a",
        }),
      );
    const { createSyncHost } = await import("../../sync/host.js");
    const feed = await createSyncHost().feed.changes(userId, 0, 1000);
    closeWorld();

    // The desktop had the old plugin too, so it copied the same workspace.
    const { sqlite, rows } = await start();
    const { createSyncHost: desktopHost } = await import("../../sync/host.js");
    const { EngineManager } = await import("../../features/sync/engines.js");
    const real = desktopHost();
    const pushed: Record<string, unknown>[] = [];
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
      http: { ...real.http, json, fetch: () => new Promise(() => {}) },
      plugins: { ...real.plugins, mirror: async () => {} },
      desktop: { ...real.desktop, applyProxy: async () => {} },
    } as unknown as typeof real;
    await real.links.create({
      userId,
      serverUrl: "http://server",
      sessionToken: "token",
    });
    const manager = new EngineManager(host, { warn: vi.fn(), error: vi.fn() });
    const engine = manager.engineFor(userId);
    await engine.syncNow();
    expect([...engine.state.failedTypes]).toEqual([]);
    expect(
      rows(`SELECT name FROM ${TABLE} WHERE user_id = ? ORDER BY name`, userId),
    ).toEqual([{ name: "Morning" }, { name: "Prod triage" }]);

    sqlite.exec(
      `UPDATE ${TABLE} SET name = 'Evening', updated_at = '2099-01-01T00:00:00.000Z' WHERE sync_id = 'sync-morning'`,
    );
    await engine.syncNow();
    manager.stopAll();
    expect(pushed.filter((op) => op.entityType === "savedWorkspaces")).toEqual([
      expect.objectContaining({
        syncId: "sync-morning",
        row: expect.objectContaining({ name: "Evening" }),
      }),
    ]);
  }, 60_000);
});
