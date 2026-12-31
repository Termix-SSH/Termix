import { afterEach, describe, expect, it } from "vitest";
import { startServer, type TestServer } from "./helpers";
import {
  containsValue,
  setSecretGuard,
} from "../../../features/snippets/secret-guard.js";

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

const host = (id: number) => ({
  id,
  userId: "user-1",
  name: `h${id}`,
  ip: "10.0.0.1",
  port: 22,
  username: "root",
  tags: null,
  folder: null,
  authType: "password",
});

/** Rows as they are in the table, oldest first. */
function seed(
  s: TestServer,
  rows: Array<[user: string, host: number, command: string, at: string]>,
): void {
  const insert = s.db.sqlite.prepare(
    "INSERT INTO p_ssh_terminal_command_history (user_id, host_id, command, executed_at) VALUES (?, ?, ?, ?)",
  );
  for (const row of rows) insert.run(...row);
}

const left = (s: TestServer) =>
  (
    s.db.sqlite
      .prepare("SELECT command FROM p_ssh_terminal_command_history ORDER BY id")
      .all() as { command: string }[]
  ).map((row) => row.command);

const DAY = "2026-03-0";

async function filled(): Promise<TestServer> {
  server = await startServer({ hosts: [host(1), host(2)] });
  seed(server, [
    ["user-1", 1, "ls", `${DAY}1T00:00:00.000Z`],
    ["user-1", 2, "Docker PS", `${DAY}2T00:00:00.000Z`],
    ["user-2", 1, "whoami", `${DAY}2T00:00:00.000Z`],
    ["user-1", 1, "docker logs 100%", `${DAY}3T00:00:00.000Z`],
    ["user-1", 1, "ls", `${DAY}4T00:00:00.000Z`],
    ["user-1", 2, "ls", `${DAY}5T00:00:00.000Z`],
  ]);
  return server;
}

const search = async (s: TestServer, query = "") => {
  const { status, body } = await s.request("GET", `/command-history${query}`);
  expect(status).toBe(200);
  return {
    ...body,
    entries: body.entries.map(
      (entry: { hostId: number; command: string }) =>
        `${entry.hostId} ${entry.command}`,
    ),
  };
};

describe("saving", () => {
  afterEach(() => setSecretGuard(null));

  it("keeps a line with a saved snippet secret in it out", async () => {
    server = await startServer({ hosts: [host(1)] });
    setSecretGuard(async (_user, text) =>
      containsValue(text, [
        "Zq81-made-up",
        "pässword-made-up",
        "a b\nKEYLINE-ONE",
      ]),
    );
    const save = async (command: string) =>
      (
        await server!.request("POST", "/command-history", {
          body: { hostId: 1, command },
        })
      ).body.saved;

    expect(await save("deploy Zq81-made-up now")).toBe(false);
    // The terminal keeps only the plain letters of a line.
    expect(await save("deploy pssword-made-up")).toBe(false);
    expect(await save("echo KEYLINE-ONE")).toBe(false);
    expect(await save("deploy now")).toBe(true);
    expect(left(server)).toEqual(["deploy now"]);
  });

  it("keeps ordinary lines and skips spaces and secrets, and says so", async () => {
    server = await startServer({ hosts: [host(1)] });
    const save = async (command: string) =>
      (
        await server!.request("POST", "/command-history", {
          body: { hostId: 1, command },
        })
      ).body.saved;
    expect(await save("ls -la")).toBe(true);
    expect(await save(" ls -la")).toBe(false);
    expect(await save("mysql -phunter2")).toBe(false);
    expect(await save("grep token app.log")).toBe(true);
    expect(left(server)).toEqual(["ls -la", "grep token app.log"]);
  });

  it("stores nothing while the user paused history", async () => {
    server = await startServer({ hosts: [host(1)] });
    await server.mock.ctx.settings.setUser("user-1", "pauseHistory", true);
    for (const user of ["user-1", "user-2"]) {
      await server.request("POST", "/command-history", {
        user,
        body: { hostId: 1, command: `ran by ${user}` },
      });
    }
    expect(left(server)).toEqual(["ran by user-2"]);
  });
});

describe("searching all hosts", () => {
  it("lists the caller's own commands newest first, one per host", async () => {
    const s = await filled();
    expect(await search(s)).toEqual({
      entries: ["2 ls", "1 ls", "1 docker logs 100%", "2 Docker PS"],
      next: null,
      total: 5,
    });
  });

  it("filters by text in any case, host and time", async () => {
    const s = await filled();
    expect((await search(s, "?text=DOCKER")).entries).toEqual([
      "1 docker logs 100%",
      "2 Docker PS",
    ]);
    expect((await search(s, "?text=0%25")).entries).toEqual([
      "1 docker logs 100%",
    ]);
    // Not wildcards.
    expect((await search(s, "?text=l_g")).entries).toEqual([]);
    expect((await search(s, "?hostId=2")).entries).toEqual([
      "2 ls",
      "2 Docker PS",
    ]);
    expect(
      (await search(s, `?since=${DAY}3T00:00:00Z&until=${DAY}5T00:00:00Z`))
        .entries,
    ).toEqual(["1 ls", "1 docker logs 100%"]);
  });

  it("pages without gaps", async () => {
    const s = await filled();
    const first = await search(s, "?limit=3");
    expect(first.entries).toEqual(["2 ls", "1 ls", "1 docker logs 100%"]);
    const second = await search(s, `?limit=3&before=${first.next}`);
    expect(second.entries).toEqual(["2 Docker PS", "1 ls"]);
    expect(second.next).toBeNull();
    expect(second).not.toHaveProperty("total");
  });

  it("reads on past a long run of the same command", async () => {
    server = await startServer({ hosts: [host(1)] });
    seed(server, [
      ["user-1", 1, "first", `${DAY}1T00:00:00.000Z`],
      ...Array.from(
        { length: 1200 },
        () =>
          ["user-1", 1, "again", `${DAY}2T00:00:00.000Z`] as [
            string,
            number,
            string,
            string,
          ],
      ),
    ]);
    expect((await search(server)).entries).toEqual(["1 again", "1 first"]);
  });

  it("reads through the index instead of the whole table", async () => {
    const s = await filled();
    const plan = s.db.sqlite
      .prepare(
        "EXPLAIN QUERY PLAN SELECT * FROM p_ssh_terminal_command_history WHERE user_id = ? AND id < ? ORDER BY id DESC LIMIT 50",
      )
      .all("user-1", 100)
      .map((row) => (row as { detail: string }).detail)
      .join(" ");
    expect(plan).toContain("idx_command_history_user_newest");
    expect(plan).not.toContain("TEMP B-TREE");
  });

  it.each(["?hostId=x", "?since=never", "?limit=0", "?before=x"])(
    "refuses %s",
    async (query) => {
      const s = await filled();
      expect((await s.request("GET", `/command-history${query}`)).status).toBe(
        400,
      );
    },
  );
});

describe("deleting with a filter", () => {
  it("deletes only the caller's matching entries", async () => {
    const s = await filled();
    const { body } = await s.request(
      "POST",
      "/command-history/delete-matching",
      { body: { text: "ls", hostId: 1 } },
    );
    expect(body).toEqual({ deleted: 2 });
    expect(left(s)).toEqual(["Docker PS", "whoami", "docker logs 100%", "ls"]);
    await s.request("POST", "/command-history/delete-matching", { body: {} });
    expect(left(s)).toEqual(["whoami"]);
  });

  it("deletes nothing on a filter it can't read", async () => {
    const s = await filled();
    const { status } = await s.request(
      "POST",
      "/command-history/delete-matching",
      { body: { until: "soon" } },
    );
    expect(status).toBe(400);
    expect(left(s)).toHaveLength(6);
  });
});

describe("old entries that look like secrets", () => {
  async function withOld(): Promise<TestServer> {
    server = await startServer({ hosts: [host(1)] });
    seed(server, [
      ["user-1", 1, "ls", `${DAY}1T00:00:00.000Z`],
      ["user-1", 1, "foo --password hunter2", `${DAY}1T00:00:00.000Z`],
      ["user-2", 1, "foo --password hunter3", `${DAY}1T00:00:00.000Z`],
    ]);
    return server;
  }

  it("counts them, deletes them on request and never asks again", async () => {
    const s = await withOld();
    const count = async () =>
      (await s.request("GET", "/command-history/secrets")).body;
    expect(await count()).toEqual({ count: 1 });
    const cleaned = await s.request("POST", "/command-history/secrets", {
      body: { action: "delete" },
    });
    expect(cleaned.body).toEqual({ deleted: 1 });
    expect(left(s)).toEqual(["ls", "foo --password hunter3"]);
    expect(await count()).toEqual({ count: 0 });
  });

  it("keeps them when the user says so", async () => {
    const s = await withOld();
    await s.request("POST", "/command-history/secrets", {
      body: { action: "keep" },
    });
    expect((await s.request("GET", "/command-history/secrets")).body).toEqual({
      count: 0,
    });
    expect(left(s)).toHaveLength(3);
  });

  it("refuses anything else", async () => {
    const s = await withOld();
    const { status } = await s.request("POST", "/command-history/secrets", {
      body: {},
    });
    expect(status).toBe(400);
  });
});
