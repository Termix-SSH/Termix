import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type TestServer } from "./helpers.js";

/** Snippets others share, on the server and as copies on a linked desktop. */

let server: TestServer;

beforeEach(async () => {
  server = await startServer({
    shareableUsers: [{ id: "user-2", username: "user-2" }],
  });
});
afterEach(() => server.close());

const entity = (type = "sharedSnippets") =>
  server.synced.find(([entry]) => entry.type === type)![0];

const wire = {
  syncId: "s-1",
  name: "Restart",
  content: "systemctl restart app",
  description: null,
  folder: "Team",
  order: 0,
  isNote: false,
  shared: { owner: "boss", permissionLevel: "view", expiresAt: null },
};

const list = async (user = "user-1") =>
  (await server.request("GET", "/", { user })).body as Array<any>;

describe("on the server", () => {
  async function share() {
    const { body } = await server.request("POST", "/", {
      body: { name: "Deploy", content: "echo deploy", folder: "Team" },
    });
    server.db.sqlite
      .prepare(
        "INSERT INTO p_snippets_snippet_access (snippet_id, user_id, granted_by) VALUES (?, 'user-2', 'user-1')",
      )
      .run(body.id);
    return body.id as number;
  }

  it("sends a shared snippet to who it is shared with only", async () => {
    await share();
    expect(await entity().load("user-1")).toEqual([]);
    expect(await entity().load("user-2")).toEqual([
      expect.objectContaining({
        name: "Deploy",
        content: "echo deploy",
        folder: "Team",
        shared: expect.objectContaining({
          owner: "user-1",
          permissionLevel: "view",
        }),
      }),
    ]);
  });

  it("gives a snippet without a sync id one and keeps it", async () => {
    const id = await share();
    server.db.sqlite
      .prepare("UPDATE p_snippets_snippets SET sync_id = NULL WHERE id = ?")
      .run(id);
    const [first] = await entity().load("user-2");
    const [second] = await entity().load("user-2");
    expect(first.syncId).toBeTruthy();
    expect(second.syncId).toBe(first.syncId);
  });

  it("stops sending a share that ran out", async () => {
    await share();
    server.db.sqlite.exec(
      "UPDATE p_snippets_snippet_access SET expires_at = '2020-01-01T00:00:00.000Z'",
    );
    expect(await entity().load("user-2")).toEqual([]);
  });
});

describe("on a linked desktop", () => {
  it("lists a copy as shared by its owner", async () => {
    await entity().write("user-1", wire);
    expect(await list()).toEqual([
      expect.objectContaining({
        name: "Restart",
        folder: "Team",
        content: "systemctl restart app",
        ownerUsername: "boss",
        permissionLevel: "view",
      }),
    ]);
    expect(await list("user-2")).toEqual([]);
  });

  it("updates the copy it has and drops it when the share ends", async () => {
    await entity().write("user-1", wire);
    await entity().write("user-1", { ...wire, name: "Restart app" });
    expect((await list()).map((row) => row.name)).toEqual(["Restart app"]);
    await entity().erase("user-1", "s-1");
    expect(await list()).toEqual([]);
  });

  it("keeps the copies of two accounts apart", async () => {
    await entity().write("user-1", wire);
    await entity().write("user-2", wire);
    await entity().erase("user-1", "s-1");
    expect(await list("user-1")).toEqual([]);
    expect(await list("user-2")).toHaveLength(1);
  });

  it("hides a copy whose share ran out", async () => {
    await entity().write("user-1", {
      ...wire,
      shared: { ...wire.shared, expiresAt: "2020-01-01T00:00:00.000Z" },
    });
    expect(await list()).toEqual([]);
  });

  it("does not change, delete or send a copy as an own snippet", async () => {
    await entity().write("user-1", wire);
    const [copy] = await list();
    const changed = await server.request("PUT", `/${copy.id}`, {
      body: { name: "Mine now" },
    });
    const gone = await server.request("DELETE", `/${copy.id}`);
    expect([changed.status, gone.status]).toEqual([404, 404]);
    expect((await list()).map((row) => row.name)).toEqual(["Restart"]);

    const own = entity("snippets");
    expect(own.shouldSync({ sharedSource: "{}" })).toBe(false);
    expect(own.shouldSync({ sharedSource: null })).toBe(true);
  });
});
