import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAYLOAD, startServer } from "./server.js";

let server: Awaited<ReturnType<typeof startServer>>;
beforeEach(async () => {
  server = await startServer();
});
afterEach(() => server.close());

const save = (name: string, user?: string) =>
  server.request("POST", "/", { name, payload: PAYLOAD }, user);
const names = async (user?: string) =>
  (await server.request("GET", "/", undefined, user)).body.map(
    (row: { name: string }) => row.name,
  );

describe("saved workspaces", () => {
  it("saves, reads, renames, updates and deletes one", async () => {
    const saved = await save(" Morning ");
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ name: "Morning", tabCount: 1 });
    const { id } = saved.body;

    const read = await server.request("GET", `/${id}`);
    expect(read.body.payload.tabs[0]).toMatchObject({
      type: "terminal",
      hostSyncId: "h",
    });

    const renamed = await server.request("PUT", `/${id}`, { name: "Evening" });
    expect(renamed.body).toMatchObject({ name: "Evening", tabCount: 1 });
    const updated = await server.request("PUT", `/${id}`, {
      payload: {
        ...PAYLOAD,
        tabs: [...PAYLOAD.tabs, { type: "docker" }, { type: "dashboard" }],
      },
    });
    // The dashboard is not counted.
    expect(updated.body).toMatchObject({ name: "Evening", tabCount: 2 });

    expect((await server.request("DELETE", `/${id}`)).status).toBe(200);
    expect(await names()).toEqual([]);
    expect((await server.request("DELETE", `/${id}`)).status).toBe(404);
  });

  it("never stores a password that was in a tab", async () => {
    await server.request("POST", "/", {
      name: "A",
      payload: {
        ...PAYLOAD,
        tabs: [{ type: "terminal", data: { password: "hunter2" } }],
      },
    });
    const stored = server.db.sqlite
      .prepare("SELECT payload FROM p_saved_workspaces_workspaces")
      .pluck()
      .get();
    expect(stored).not.toContain("hunter2");
  });

  it("keeps the order it is given", async () => {
    const ids: number[] = [];
    for (const name of ["A", "B", "C"]) ids.push((await save(name)).body.id);
    const moved = await server.request("PUT", "/order", {
      positions: [ids[2], ids[0], ids[1]].map((id, sortOrder) => ({
        id,
        sortOrder,
      })),
    });
    expect(moved.body).toEqual({ updated: 3 });
    expect(await names()).toEqual(["C", "A", "B"]);
    await save("D");
    expect(await names()).toEqual(["C", "A", "B", "D"]);
  });

  it("keeps each person to their own", async () => {
    const { id } = (await save("Mine")).body;
    expect(await names("user-2")).toEqual([]);
    for (const [method, body] of [
      ["GET", undefined],
      ["PUT", { name: "Taken" }],
      ["DELETE", undefined],
    ] as const) {
      const answer = await server.request(method, `/${id}`, body, "user-2");
      expect(answer.status, method).toBe(404);
    }
    const moved = await server.request(
      "PUT",
      "/order",
      { positions: [{ id, sortOrder: 9 }] },
      "user-2",
    );
    expect(moved.body).toEqual({ updated: 0 });
    expect(await names()).toEqual(["Mine"]);
  });

  it("refuses bad names and payloads", async () => {
    for (const body of [
      { name: "", payload: PAYLOAD },
      { name: "x".repeat(81), payload: PAYLOAD },
      { name: "A" },
      { name: "A", payload: { tabs: "x" } },
    ]) {
      expect((await server.request("POST", "/", body)).status).toBe(400);
    }
    const { id } = (await save("A")).body;
    expect((await server.request("PUT", `/${id}`, { name: " " })).status).toBe(
      400,
    );
    expect((await server.request("PUT", `/${id}`, { payload: 1 })).status).toBe(
      400,
    );
    expect((await server.request("GET", "/nope")).status).toBe(404);
  });

  it("stops at 100 for one person", async () => {
    const insert = server.db.sqlite.prepare(
      "INSERT INTO p_saved_workspaces_workspaces (user_id, name, payload) VALUES ('user-1', 'x', '{}')",
    );
    for (let i = 0; i < 100; i++) insert.run();
    const full = await save("One more");
    expect(full.status).toBe(409);
    expect(full.body.code).toBe("TOO_MANY_WORKSPACES");
    expect((await save("Theirs", "user-2")).status).toBe(201);
  });

  it("needs the permission", async () => {
    await server.close();
    server = await startServer([]);
    expect((await server.request("GET", "/")).status).toBe(403);
    expect((await save("A")).status).toBe(403);
  });

  it("goes with the account's data", async () => {
    await save("Mine");
    await save("Theirs", "user-2");
    server.mock.ctx.events.emit("user.data_wiped", { userId: "user-1" });
    await vi.waitFor(async () => expect(await names()).toEqual([]));
    expect(await names("user-2")).toEqual(["Theirs"]);
    server.db.sqlite.pragma("foreign_keys = ON");
    server.db.sqlite.exec("DELETE FROM users WHERE id = 'user-2'");
    expect(await names("user-2")).toEqual([]);
  });

  it("reads a synced row the way it reads a request", async () => {
    const [entity] = server.synced;
    const row = { name: "A", payload: JSON.stringify({ ...PAYLOAD, x: 1 }) };
    const read = await entity.deserialize(row);
    expect(JSON.parse(read.payload)).not.toHaveProperty("x");
    await expect(
      entity.deserialize({ ...row, payload: "{}" }),
    ).rejects.toThrow();
  });
});
