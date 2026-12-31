import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startServer, type TestServer } from "./helpers.js";

let server: TestServer;

beforeEach(async () => {
  server = await startServer();
  server.mock.ctx.hosts.checkAccess = vi.fn(async (hostId: number) => ({
    hasAccess: hostId !== 9,
    isOwner: true,
    isShared: false,
  }));
});

afterEach(async () => {
  await server.close();
});

async function snippet(content = "uptime", isNote = false) {
  const made = await server.request("POST", "/", {
    body: { name: "Uptime", content, isNote },
  });
  return made.body.id as number;
}

const body = (snippetId: number, more: object = {}) => ({
  snippetId,
  target: { type: "hosts", hostIds: [1] },
  repeat: { kind: "daily", hour: 3, minute: 0 },
  zone: "America/Chicago",
  ...more,
});

const post = (data: unknown, user?: string) =>
  server.request("POST", "/schedules", { body: data, user });

describe("snippet schedule routes", () => {
  it("creates, lists, changes and deletes a schedule, with audit rows", async () => {
    const record = vi.fn(async (_entry: { action: string }) => {});
    server.mock.ctx.audit.record = record;
    const id = await snippet();
    const made = await post(body(id));
    expect(made.status).toBe(201);
    expect(made.body.nextRunAt).toBeTruthy();

    const list = await server.request("GET", `/schedules?snippetId=${id}`);
    expect(list.body.schedules).toHaveLength(1);
    expect(
      (await server.request("GET", "/schedules", { user: "user-2" })).body
        .schedules,
    ).toEqual([]);

    const path = `/schedules/${made.body.id}`;
    const off = await server.request("PUT", path, {
      body: body(id, { enabled: false }),
    });
    expect(off.body).toMatchObject({ enabled: false, nextRunAt: null });

    for (const method of ["PUT", "DELETE"]) {
      const answer = await server.request(method, path, {
        user: "user-2",
        body: body(id),
      });
      expect(answer.status).toBe(404);
    }
    expect((await server.request("DELETE", path)).status).toBe(200);
    expect(record.mock.calls.map(([entry]) => entry.action)).toEqual(
      expect.arrayContaining([
        "snippets_schedule_create",
        "snippets_schedule_update",
        "snippets_schedule_delete",
      ]),
    );
  });

  it("refuses what it could not run", async () => {
    const id = await snippet("echo $INPUT_1");
    expect((await post(body(id))).body.error).toContain("INPUT_1");
    expect(
      (await post(body(id, { inputValues: { INPUT_1: "a" } }))).status,
    ).toBe(201);
    expect((await post(body(await snippet("x", true)))).status).toBe(400);
    expect(
      (
        await post(
          body(await snippet(), { target: { type: "hosts", hostIds: [9] } }),
        )
      ).status,
    ).toBe(403);
    expect((await post(body(id), "user-2")).status).toBe(404);
    expect((await post(body(999))).status).toBe(404);
    expect(
      (await post(body(id, { repeat: { kind: "every", minutes: 1 } }))).status,
    ).toBe(400);
  });

  it("limits how many one person has", async () => {
    const id = await snippet();
    for (let i = 0; i < 25; i++) {
      expect((await post(body(id))).status).toBe(201);
    }
    expect((await post(body(id))).body.error).toContain("25");
  });

  it("moves a shared snippet's schedule only when asked", async () => {
    const id = await snippet();
    server.db.sqlite
      .prepare(
        "INSERT INTO p_snippets_snippet_access (snippet_id, user_id, granted_by) VALUES (?, 'user-2', 'user-1')",
      )
      .run(id);
    const made = await post(body(id), "user-2");
    await server.request("PUT", `/${id}`, { body: { content: "df -h" } });
    const list = await server.request("GET", "/schedules", { user: "user-2" });
    expect(list.body.schedules[0].newerVersion).toBe(true);
    const moved = await server.request(
      "POST",
      `/schedules/${made.body.id}/use-latest`,
      { user: "user-2", body: {} },
    );
    expect(moved.body.newerVersion).toBe(false);
  });
});
