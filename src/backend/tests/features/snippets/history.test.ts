import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startServer, type TestServer } from "./helpers.js";

let server: TestServer;

beforeEach(async () => {
  server = await startServer();
});

afterEach(async () => {
  await server.close();
});

async function create(content = "echo one") {
  const made = await server.request("POST", "/", {
    body: { name: "Deploy", content, description: "first" },
  });
  return made.body.id as number;
}

const put = (id: number, body: unknown, user?: string) =>
  server.request("PUT", `/${id}`, { body, user });

const versions = async (id: number, user?: string) =>
  (await server.request("GET", `/${id}/versions`, { user })).body.versions;

describe("snippet version history", () => {
  it("keeps what a snippet read before each change", async () => {
    const id = await create();
    await put(id, { content: "echo two" });
    await put(id, { description: "second" });
    const found = await versions(id);
    expect(found.map((v: any) => [v.content, v.description])).toEqual([
      ["echo two", "first"],
      ["echo one", "first"],
    ]);
    expect(found[0].changedBy).toBe("user-1");
    expect(Date.parse(found[0].changedAt)).not.toBeNaN();
  });

  it("ignores a save that changes neither content nor description", async () => {
    const id = await create();
    await put(id, { name: "Renamed", content: "echo one ", folder: "a" });
    expect(await versions(id)).toEqual([]);
  });

  it("keeps the last 50", async () => {
    const id = await create("echo 0");
    for (let i = 1; i <= 55; i++) await put(id, { content: `echo ${i}` });
    const found = await versions(id);
    expect(found).toHaveLength(50);
    expect(found[0].content).toBe("echo 54");
    expect(found.at(-1).content).toBe("echo 5");
  });

  it("restores a version, which keeps the current one too", async () => {
    const id = await create();
    await put(id, { content: "echo two" });
    const [first] = await versions(id);
    const restored = await server.request(
      "POST",
      `/${id}/versions/${first.id}/restore`,
      { body: {} },
    );
    expect(restored.body.content).toBe("echo one");
    expect((await versions(id))[0].content).toBe("echo two");
  });

  it("refuses a restore made against an older copy", async () => {
    const id = await create();
    const loaded = await server.request("GET", `/${id}`);
    await put(id, { content: "echo two" });
    const [first] = await versions(id);
    const answer = await server.request(
      "POST",
      `/${id}/versions/${first.id}/restore`,
      { body: { editVersion: loaded.body.editVersion } },
    );
    expect(answer.status).toBe(409);
    expect(answer.body.code).toBe("EDIT_CONFLICT");
  });

  it("shows a shared snippet's history but only lets its owner restore", async () => {
    const id = await create();
    await put(id, { content: "echo two" });
    expect(
      (await server.request("GET", `/${id}/versions`, { user: "user-2" }))
        .status,
    ).toBe(404);

    server.db.sqlite
      .prepare(
        "INSERT INTO p_snippets_snippet_access (snippet_id, user_id, granted_by) VALUES (?, 'user-2', 'user-1')",
      )
      .run(id);
    const seen = await versions(id, "user-2");
    expect(seen).toHaveLength(1);
    const refused = await server.request(
      "POST",
      `/${id}/versions/${seen[0].id}/restore`,
      { user: "user-2", body: {} },
    );
    expect(refused.status).toBe(404);
  });

  it("keeps a change that came over sync", async () => {
    const id = await create();
    const [, options] = server.synced.find(
      ([entity]) => entity.type === "snippets",
    )!;
    options.onReplace(
      { id, userId: "user-1", content: "echo one", description: "first" },
      { content: "echo from the desktop" },
    );
    await vi.waitFor(async () =>
      expect((await versions(id))[0]?.content).toBe("echo one"),
    );
  });

  it("drops the history with the snippet", async () => {
    const id = await create();
    await put(id, { content: "echo two" });
    await server.request("DELETE", `/${id}`);
    const left = server.db.sqlite
      .prepare("SELECT count(*) AS n FROM p_snippets_versions")
      .get() as { n: number };
    expect(left.n).toBe(0);
  });
});
