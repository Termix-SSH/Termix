import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type TestServer } from "./helpers.js";

let server: TestServer;

beforeEach(async () => {
  server = await startServer();
});

afterEach(async () => {
  await server.close();
});

async function create(
  overrides: Record<string, unknown> = {},
  user = "user-1",
) {
  const res = await server.request("POST", "/", {
    user,
    body: { name: "Deploy", content: "echo deploy", ...overrides },
  });
  expect(res.status).toBe(201);
  return res.body;
}

describe("snippet routes", () => {
  it("creates and lists snippets, tagging owned ones as not shared", async () => {
    const created = await create();
    expect(created).toMatchObject({ name: "Deploy", content: "echo deploy" });
    expect(created.syncId).toEqual(expect.any(String));

    const list = await server.request("GET", "/");
    expect(list.body).toEqual([
      expect.objectContaining({ id: created.id, isShared: false }),
    ]);
  });

  it("rejects a missing name or content", async () => {
    expect(
      (await server.request("POST", "/", { body: { content: "x" } })).status,
    ).toBe(400);
    expect(
      (await server.request("POST", "/", { body: { name: "x" } })).status,
    ).toBe(400);
  });

  it("gets, updates and deletes a snippet", async () => {
    const created = await create();

    const got = await server.request("GET", `/${created.id}`);
    expect(got.status).toBe(200);
    expect(got.body.id).toBe(created.id);

    const updated = await server.request("PUT", `/${created.id}`, {
      body: { content: "echo updated" },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.content).toBe("echo updated");

    const deleted = await server.request("DELETE", `/${created.id}`);
    expect(deleted.status).toBe(200);
    expect((await server.request("GET", `/${created.id}`)).status).toBe(404);
  });

  it("refuses a save made from an older copy", async () => {
    const created = await create();
    const path = `/${created.id}`;
    const { editVersion } = (await server.request("GET", path)).body;
    const first = await server.request("PUT", path, {
      body: { content: "echo theirs", editVersion },
    });
    expect(first.status).toBe(200);

    const second = await server.request("PUT", path, {
      body: { name: "Mine", editVersion },
    });
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({
      code: "EDIT_CONFLICT",
      changed: ["content"],
      current: { name: "Deploy", content: "echo theirs" },
    });
    const third = await server.request("PUT", path, {
      body: { name: "Mine", editVersion: second.body.current.editVersion },
    });
    expect(third.body).toMatchObject({ name: "Mine", content: "echo theirs" });

    // An app that knows no versions saves as before.
    const old = await server.request("PUT", path, { body: { name: "Old" } });
    expect(old.status).toBe(200);
  });

  it("keeps snippets isolated per user", async () => {
    await create({ name: "Owner snippet" }, "user-1");
    const list = await server.request("GET", "/", { user: "user-2" });
    expect(list.body).toEqual([]);
  });

  it("creates, renames and deletes a folder, moving its snippets to the root", async () => {
    const folder = await server.request("POST", "/folders", {
      body: { name: "prod", color: "#fff", icon: "server" },
    });
    expect(folder.status).toBe(201);

    const conflict = await server.request("POST", "/folders", {
      body: { name: "prod" },
    });
    expect(conflict.status).toBe(409);

    const rename = await server.request("PUT", "/folders/rename", {
      body: { oldName: "prod", newName: "production" },
    });
    expect(rename.status).toBe(200);

    const snippet = await create({ folder: "production" });
    expect(snippet.folder).toBe("production");

    const deleteFolder = await server.request("DELETE", "/folders/production");
    expect(deleteFolder.status).toBe(200);

    const afterDelete = await server.request("GET", `/${snippet.id}`);
    expect(afterDelete.body.folder).toBeNull();
  });

  it("reorders snippets, and refuses a body without them", async () => {
    const a = await create({ name: "a" });
    const b = await create({ name: "b" });

    const reordered = await server.request("PUT", "/reorder", {
      body: {
        snippets: [
          { id: a.id, order: 2 },
          { id: b.id, order: 1 },
        ],
      },
    });
    expect(reordered.status).toBe(200);

    expect((await server.request("PUT", "/reorder", { body: {} })).status).toBe(
      400,
    );
  });

  it("exports and bulk-imports snippets and folders", async () => {
    await create({ name: "Exportable" });
    const exported = await server.request("GET", "/export");
    expect(exported.status).toBe(200);
    expect(exported.body.snippets).toHaveLength(1);

    const imported = await server.request("POST", "/bulk-import", {
      body: {
        snippets: [{ name: "Imported", content: "echo hi" }],
        folders: [],
        overwrite: false,
      },
    });
    expect(imported.status).toBe(200);
    expect(imported.body.snippetsImported).toBe(1);
  });

  it("keeps a note a note and the host filter as it was after an import", async () => {
    await create({ name: "Steps", isNote: true, hostFilter: ["tag:web"] });
    const { body: exported } = await server.request("GET", "/export");

    const { body } = await server.request("POST", "/bulk-import", {
      user: "user-2",
      body: exported,
    });

    expect(body.snippetsImported).toBe(1);
    const theirs = await server.request("GET", "/", { user: "user-2" });
    expect(theirs.body[0]).toMatchObject({
      isNote: true,
      hostFilter: '["tag:web"]',
    });
  });

  it("imports the good entries of a damaged file", async () => {
    const { status, body } = await server.request("POST", "/bulk-import", {
      body: {
        snippets: [
          null,
          "text",
          { name: "Odd", content: "ls", description: 5, order: "first" },
        ],
        folders: [null, { name: " Ops ", color: 7 }, { name: "Ops" }],
      },
    });

    expect(status).toBe(200);
    expect(body).toMatchObject({
      snippetsImported: 1,
      foldersImported: 1,
      foldersSkipped: 1,
      failed: 3,
    });
  });

  it("refuses an edit with fields of the wrong kind", async () => {
    const snippet = await create();
    for (const change of [
      { name: "  " },
      { content: "" },
      { name: 5 },
      { description: {} },
      { folder: 3 },
      { order: null },
      { isNote: "yes" },
    ]) {
      const result = await server.request("PUT", `/${snippet.id}`, {
        body: change,
      });
      expect([change, result.status]).toEqual([change, 400]);
    }
    const made = await server.request("POST", "/", {
      body: { name: "A", content: "b", folder: 3 },
    });
    expect(made.status).toBe(400);
  });

  it("deletes and colors a folder with a % in its name", async () => {
    for (const name of ["100%", "a%20b"]) {
      await server.request("POST", "/folders", { body: { name } });
      const path = `/folders/${encodeURIComponent(name)}`;

      const colored = await server.request("PUT", `${path}/metadata`, {
        body: { color: "red" },
      });
      expect(colored.body).toMatchObject({ name, color: "red" });
      expect((await server.request("DELETE", path)).status).toBe(200);
    }
    expect((await server.request("GET", "/folders")).body).toEqual([]);
  });

  it("shares only the folder asked for when its name has wildcards", async () => {
    await create({ name: "In", folder: "a_c" });
    await create({ name: "Under", folder: "a_c / x" });
    await create({ name: "Other", folder: "abc / x" });

    const shared = await server.request("PUT", "/folder/share", {
      body: { folder: "a_c", targetType: "user", targetUserId: "user-2" },
    });

    expect(shared.body.snippetsShared).toBe(2);
  });

  it("stores when a share ends as a date it can compare", async () => {
    const snippet = await create();
    const share = (expiresAt: unknown) =>
      server.request("POST", `/${snippet.id}/share`, {
        body: { targetType: "user", targetUserId: "user-2", expiresAt },
      });

    expect((await share("next week")).status).toBe(400);
    expect((await share(5)).status).toBe(400);
    expect((await share("2099-01-02T03:04:05+02:00")).status).toBe(200);
    const access = await server.request("GET", `/${snippet.id}/access`);
    expect(access.body[0].expiresAt).toBe("2099-01-02T01:04:05.000Z");
  });

  it("shares a snippet with another user, who can then read it as shared", async () => {
    const snippet = await create();

    const share = await server.request("POST", `/${snippet.id}/share`, {
      body: { targetType: "user", targetUserId: "user-2" },
    });
    expect(share.status).toBe(200);

    const sharedList = await server.request("GET", "/shared", {
      user: "user-2",
    });
    expect(sharedList.body.sharedSnippets).toEqual([
      expect.objectContaining({ id: snippet.id, name: snippet.name }),
    ]);

    const visibleToOwner = await server.request("GET", `/${snippet.id}/access`);
    expect(visibleToOwner.status).toBe(200);
    expect(visibleToOwner.body).toHaveLength(1);

    const revoke = await server.request(
      "DELETE",
      `/${snippet.id}/access/${visibleToOwner.body[0].id}`,
    );
    expect(revoke.status).toBe(200);

    const afterRevoke = await server.request("GET", "/shared", {
      user: "user-2",
    });
    expect(afterRevoke.body.sharedSnippets).toEqual([]);
  });

  it("refuses sharing a snippet the caller does not own", async () => {
    const snippet = await create({}, "user-1");
    const attempt = await server.request("POST", `/${snippet.id}/share`, {
      user: "user-2",
      body: { targetType: "user", targetUserId: "user-1" },
    });
    expect(attempt.status).toBe(403);
  });

  it("shares every snippet in a folder at once", async () => {
    await create({ name: "s1", folder: "team" });
    await create({ name: "s2", folder: "team" });

    const share = await server.request("PUT", "/folder/share", {
      body: { folder: "team", targetType: "user", targetUserId: "user-2" },
    });
    expect(share.status).toBe(200);
    expect(share.body.snippetsShared).toBe(2);
  });

  it("denies every route without its permission", async () => {
    const denied = await startServer({ permissions: [] });
    try {
      expect((await denied.request("GET", "/")).status).toBe(403);
      expect((await denied.request("POST", "/", { body: {} })).status).toBe(
        403,
      );
      expect((await denied.request("GET", "/folders")).status).toBe(403);
      expect(
        (await denied.request("POST", "/folders", { body: { name: "x" } }))
          .status,
      ).toBe(403);
    } finally {
      await denied.close();
    }
  });

  it("lets execute run without any snippets.* permission", async () => {
    const noPerms = await startServer({ permissions: [] });
    try {
      const res = await noPerms.request("POST", "/execute", {
        body: { snippetId: 999, hostId: 1 },
      });
      // 404 (no accessible snippet), not 403: execute needs no grant.
      expect(res.status).toBe(404);
    } finally {
      await noPerms.close();
    }
  });

  it("rejects executing a note", async () => {
    const note = await server.request("POST", "/", {
      body: { name: "Note", content: "remember this", isNote: true },
    });
    const res = await server.request("POST", "/execute", {
      body: { snippetId: note.body.id, hostId: 1 },
    });
    expect(res.status).toBe(400);
  });

  it("404s executing a snippet the caller cannot see", async () => {
    const res = await server.request("POST", "/execute", {
      body: { snippetId: 999, hostId: 1 },
    });
    expect(res.status).toBe(404);
  });
});
