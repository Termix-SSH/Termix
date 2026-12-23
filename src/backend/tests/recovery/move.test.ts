import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../../recovery/cli.js";
import { hidePassword, parseMoveArgs } from "../../recovery/move.js";
import { connectRemoteDatabase } from "../../database/db/connect.js";
import { openRemoteSession } from "../../server-backup/remote-session.js";
import { dropTermixTables } from "../../server-backup/write-database.js";
import {
  fillSqlite,
  makeServer,
  openSqlite,
  runAs,
  VERSION,
  type TestServer,
} from "../server-backup/support.js";

vi.mock("../../utils/app-version.js", () => ({
  getLocalVersion: () => VERSION,
}));

const live = process.env.TEST_POSTGRES_URL;
let server: TestServer;
let said: string[];

beforeEach(async () => {
  for (const name of [
    "ENCRYPTION_KEY",
    "DATABASE_KEY",
    "JWT_SECRET",
    "DATABASE_DIALECT",
    "DATABASE_URL",
    "DATABASE_SSL",
  ]) {
    vi.stubEnv(name, undefined);
  }
  server = makeServer();
  said = [];
  vi.spyOn(console, "log").mockImplementation((line) => void said.push(line));
  vi.spyOn(console, "error").mockImplementation((line) => void said.push(line));
  runAs(server);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(server.dir, { recursive: true, force: true });
});

const run = (...argv: string[]) =>
  main(["move-database", ...argv], { dataDir: server.dir, waitMs: 600 });

describe("termix-recover move-database", () => {
  it("reads its arguments", () => {
    expect(parseMoveArgs(["sqlite"])).toEqual({ target: "sqlite" });
    expect(parseMoveArgs(["--url-file", "a", "--ssl", "no-verify"])).toEqual({
      urlFile: "a",
      ssl: "no-verify",
    });
    for (const wrong of [[], ["a", "b"], ["a", "--url-file", "b"], ["--x"]]) {
      expect(parseMoveArgs(wrong), wrong.join(" ")).toBeNull();
    }
  });

  it("never shows a password", () => {
    expect(hidePassword("postgres://me:se@cr:et@db:5432/termix?a=b")).toBe(
      "postgres://me:<password>@db:5432/termix?a=b",
    );
    expect(hidePassword("mysql://me@db/termix")).toBe("mysql://me@db/termix");
    expect(hidePassword("mysql://me:se/cr@db/termix")).not.toContain("cr@");
    expect(hidePassword("mysql://db/termix?password=secret")).not.toContain(
      "secret",
    );
  });

  it("takes only a database it knows", async () => {
    expect(await run("oracle://me:secret@db/termix")).toBe(2);
    expect(said.join("\n")).toMatch(/postgres:\/\//);
    expect(said.join("\n")).not.toContain("secret");
  });

  it("refuses while Termix runs", async () => {
    const dir = path.join(server.dir, ".recovery");
    const answering = setInterval(() => {
      const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
      for (const name of names.filter((n) => n.endsWith(".request.json"))) {
        fs.writeFileSync(
          path.join(dir, name.replace("request", "result")),
          '{"ok":true,"message":"1 admin(s)"}',
        );
        fs.rmSync(path.join(dir, name));
      }
    }, 20);
    try {
      expect(await run("postgres://me:secret@127.0.0.1:1/termix")).toBe(1);
    } finally {
      clearInterval(answering);
    }
    expect(said.join("\n")).toContain("Termix is running");
  });

  it("says when the new database does not answer", async () => {
    await fillSqlite(server);
    const db = openSqlite(server);
    db.prepare(
      "INSERT INTO settings (key, value) VALUES ('termix_last_version', ?)",
    ).run(VERSION);
    db.close();
    expect(await run("postgres://me:secret@127.0.0.1:1/termix")).toBe(1);
    expect(said.join("\n")).toContain("ECONNREFUSED");
    expect(said.at(-1)).toBe("The old database was not changed.");
  }, 20_000);

  it.skipIf(!live)(
    "moves the server and says which settings to use",
    async () => {
      const db = await connectRemoteDatabase("postgres", {
        DATABASE_URL: live,
      });
      const drop = async () => {
        const session = await openRemoteSession("postgres", db);
        await dropTermixTables(session);
        session.close();
      };
      await drop();
      try {
        await fillSqlite(server);
        const old = openSqlite(server);
        old
          .prepare(
            "INSERT INTO settings (key, value) VALUES ('termix_last_version', ?)",
          )
          .run(VERSION);
        old.close();
        const file = path.join(server.dir, "url");
        fs.writeFileSync(file, `${live}\n`);
        expect(await run("--url-file", file)).toBe(0);
        const text = said.join("\n");
        expect(text).toContain("DATABASE_DIALECT=postgres");
        expect(text).toContain(`DATABASE_URL=${hidePassword(live!)}`);
        expect(text).toMatch(/each table is the same on both sides/);
        expect(await run("--url-file", file)).toBe(1);
        expect(said.at(-2)).toContain("already has");
      } finally {
        await drop();
        await (
          db as unknown as { $client: { end(): Promise<void> } }
        ).$client.end();
      }
    },
    60_000,
  );
});
