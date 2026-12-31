import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  ALICE,
  openWorld,
  TEST_USER,
  type World,
} from "../trash/trash-world.js";

let world: World;
let app: express.Express;
let signedInAs = TEST_USER;
let emitted: number[] = [];
let uploads: string;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "termix-import-"));

const rows = (sql: string, ...args: unknown[]) => world.rows(sql, ...args);

beforeAll(async () => {
  world = await openWorld();
  const signedIn: express.RequestHandler = (req, _res, next) => {
    (req as unknown as { userId: string }).userId = signedInAs;
    next();
  };
  const { registerExportRoute } =
    await import("../../database/export-routes.js");
  const { registerImportRoute, emptyUploadsDir } =
    await import("../../database/import-routes.js");
  const { pluginEvents, TOPICS } = await import("../../plugins/events.js");
  pluginEvents.on(TOPICS.hostCreated, (payload) =>
    emitted.push((payload as { hostId: number }).hostId),
  );
  uploads = path.join(process.env.DATA_DIR!, "uploads");
  fs.mkdirSync(uploads, { recursive: true });
  // From an import that was cut off, with passwords in it.
  fs.writeFileSync(path.join(uploads, "left.sqlite"), "old");
  emptyUploadsDir();
  expect(fs.readdirSync(uploads)).toEqual([]);
  app = express();
  app.use(express.json());
  registerExportRoute(app, signedIn);
  registerImportRoute(app, signedIn);
}, 60_000);

afterAll(() => {
  world?.close();
  fs.rmSync(scratch, { recursive: true, force: true });
});

beforeEach(() => {
  signedInAs = ALICE;
  emitted = [];
  world.sqlite.prepare("DELETE FROM ssh_data WHERE user_id = ?").run(ALICE);
  world.sqlite
    .prepare("DELETE FROM ssh_credentials WHERE user_id = ?")
    .run(ALICE);
});

let files = 0;
/** An export with only the tables and columns a test needs. */
function exportFile(sql: string): string {
  const file = path.join(scratch, `${++files}.sqlite`);
  const db = new Database(file);
  db.exec(sql);
  db.close();
  return file;
}

const upload = (file: string) =>
  request(app).post("/database/import").attach("file", file);

async function aliceHosts() {
  const { createCurrentHostRepository } =
    await import("../../database/repositories/factory.js");
  const hosts =
    await createCurrentHostRepository().listDecryptedByUserId(ALICE);
  return new Map(hosts.map((host) => [host.ip, host]));
}

const OLD_EXPORT = `
  CREATE TABLE ssh_credentials (id INTEGER, name TEXT, auth_type TEXT, username TEXT, password TEXT);
  CREATE TABLE ssh_data (id INTEGER, name TEXT, ip TEXT, port INTEGER, username TEXT, auth_type TEXT, credential_id INTEGER, jump_hosts TEXT);
  INSERT INTO ssh_credentials VALUES (7, 'fresh', 'password', 'root', 'pw'), (8, 'no name', 'password', NULL, 'pw');
  INSERT INTO ssh_data VALUES
    (1, 'inner', '10.0.0.1', 22, 'root', 'credential', 7, '[{"hostId":2},{"hostId":3}]'),
    (2, 'edge', '10.0.0.2', 2223, 'root', 'credential', 8, NULL),
    (3, 'middle', '10.0.0.3', 22, 'root', 'credential', 99, '[]'),
    (4, 'lost', '10.0.0.4', 22, 'root', 'none', NULL, '[{"hostId":55}]');
`;

it("brings every host and credential of an export to another user", async () => {
  const { createCurrentHostRepository, createCurrentCredentialRepository } =
    await import("../../database/repositories/factory.js");
  const [web, gateway] = rows(
    "SELECT id FROM ssh_data WHERE user_id = ?",
    TEST_USER,
  );
  await createCurrentHostRepository().updateEncryptedForUser(
    TEST_USER,
    Number(web.id),
    {
      password: "host secret",
      notes: "rack 4",
      sudoPassword: "sudo secret",
      parentHostId: Number(gateway.id),
      icon: "server",
      sortOrder: 3,
    },
  );
  await createCurrentCredentialRepository().createEncryptedForUser(TEST_USER, {
    userId: TEST_USER,
    name: "Exported login",
    authType: "key",
    username: "deploy",
    key: "key text",
    certPublicKey: "cert line",
  });
  const hosts =
    await createCurrentHostRepository().listDecryptedByUserId(TEST_USER);
  const credentials =
    await createCurrentCredentialRepository().listDecryptedByUserId(TEST_USER);

  signedInAs = TEST_USER;
  const download = await request(app)
    .post("/database/export")
    .buffer(true)
    .parse((res, done) => {
      const parts: Buffer[] = [];
      res.on("data", (part: Buffer) => parts.push(part));
      res.on("end", () => done(null, Buffer.concat(parts)));
    });
  expect(download.status).toBe(200);
  const file = path.join(scratch, "real.termix-export.sqlite");
  fs.writeFileSync(file, download.body);

  signedInAs = ALICE;
  const { body } = await upload(file);
  expect(body.summary).toMatchObject({
    sshHostsImported: hosts.length,
    sshCredentialsImported: credentials.length,
    errors: [],
  });

  const imported =
    await createCurrentHostRepository().listDecryptedByUserId(ALICE);
  const nameOf = (list: typeof hosts, id: number | null) =>
    list.find((host) => host.id === id)?.name;
  expect(imported.map((host) => nameOf(imported, host.parentHostId))).toEqual(
    hosts.map((host) => nameOf(hosts, host.parentHostId)),
  );
  // Ids and dates are new, and chains and logins point at the new rows.
  const same = (host: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(host).filter(
        ([key]) =>
          ![
            "id",
            "userId",
            "syncId",
            "createdAt",
            "updatedAt",
            "credentialId",
            "jumpHosts",
            "parentHostId",
            "defaultOverrides",
          ].includes(key),
      ),
    );
  expect(imported.map(same)).toEqual(hosts.map(same));
  const copied =
    await createCurrentCredentialRepository().listDecryptedByUserId(ALICE);
  expect(copied.find(({ name }) => name === "Exported login")).toMatchObject({
    username: "deploy",
    key: "key text",
    certPublicKey: "cert line",
  });
});

it("points hosts at the credentials imported with them", async () => {
  await upload(exportFile(OLD_EXPORT));
  const hosts = await aliceHosts();
  const ids = Object.fromEntries(
    rows("SELECT id, name FROM ssh_credentials WHERE user_id = ?", ALICE).map(
      ({ id, name }) => [name, id],
    ),
  );
  expect(hosts.get("10.0.0.1")!.credentialId).toBe(ids.fresh);
  expect(hosts.get("10.0.0.2")!.credentialId).toBe(ids["no name"]);
  expect(hosts.get("10.0.0.3")!.credentialId).toBeNull();
  expect(hosts.get("10.0.0.2")).toMatchObject({ port: 2223, sshPort: 2223 });
});

it("points jump hosts at the hosts imported with them", async () => {
  const { body } = await upload(exportFile(OLD_EXPORT));
  const hosts = await aliceHosts();
  expect(JSON.parse(hosts.get("10.0.0.1")!.jumpHosts!)).toEqual([
    { hostId: hosts.get("10.0.0.2")!.id },
    { hostId: hosts.get("10.0.0.3")!.id },
  ]);
  expect(hosts.get("10.0.0.4")!.jumpHosts).toBeNull();
  expect(body.summary.sshHostsImported).toBe(4);
  expect(body.summary.errors).toEqual([
    "lost was imported without its jump hosts: Jump host 55 failed to import",
  ]);
});

it("skips what is already there when a file is imported again", async () => {
  await upload(exportFile(OLD_EXPORT));
  const { body } = await upload(exportFile(OLD_EXPORT));
  expect(body.summary).toMatchObject({
    sshHostsImported: 0,
    sshCredentialsImported: 0,
    skippedItems: 6,
  });
});

it("keeps the connection type and port knock sequence", async () => {
  await upload(
    exportFile(`${OLD_EXPORT}
      ALTER TABLE ssh_data ADD COLUMN connection_type TEXT;
      ALTER TABLE ssh_data ADD COLUMN port_knock_sequence TEXT;
      UPDATE ssh_data SET connection_type = 'rdp', port_knock_sequence = '[{"port":7000}]' WHERE id = 1;
    `),
  );
  const hosts = await aliceHosts();
  expect(hosts.get("10.0.0.1")).toMatchObject({
    connectionType: "rdp",
    portKnockSequence: '[{"port":7000}]',
  });
  expect(hosts.get("10.0.0.2")!.connectionType).toBe("ssh");
});

it("publishes host.created once for each imported host", async () => {
  await upload(exportFile(OLD_EXPORT));
  const ids = [...(await aliceHosts()).values()].map(({ id }) => id);
  expect(emitted.sort()).toEqual(ids.sort());
});

it("says no to a file that is not a database, and to an empty one", async () => {
  const text = path.join(scratch, "text.sqlite");
  fs.writeFileSync(text, "definitely not a database");
  expect((await upload(text)).status).toBe(400);
  const empty = path.join(scratch, "empty.sqlite");
  fs.writeFileSync(empty, "");
  expect((await upload(empty)).status).toBe(400);
});

it("removes the uploaded file every time", async () => {
  await upload(exportFile(OLD_EXPORT));
  signedInAs = "nobody";
  expect((await upload(exportFile(OLD_EXPORT))).status).toBe(404);
  expect(fs.readdirSync(uploads)).toEqual([]);
});
