// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  verifyBackup,
  VerifyProblem,
} from "../../server-backup/verify-backup.js";
import {
  backUp,
  fillSqlite,
  makeServer,
  openSqlite,
  PASSPHRASE,
  writeFiles,
  type TestServer,
} from "./support.js";

let server: TestServer;
const verify = (file: string, passphrase = PASSPHRASE) =>
  verifyBackup(file, passphrase, server.dir);
const leftovers = () => fs.readdirSync(path.join(server.dir, ".restore"));

beforeEach(async () => {
  server = makeServer();
  await fillSqlite(server);
  writeFiles(server);
});

afterEach(() => {
  fs.rmSync(server.dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("checking a backup", () => {
  it("opens it, builds the database and compares the counts", async () => {
    const file = await backUp(server);
    const found = await verify(file);
    expect(found.tables).toBeGreaterThan(50);
    expect(found.rows).toBeGreaterThan(50);
    expect(found.files).toBeGreaterThan(3);
    expect(leftovers()).not.toContainEqual(expect.stringMatching(/^verify-/));
  });

  it("refuses a changed or cut off file and a wrong passphrase", async () => {
    const file = await backUp(server);
    await expect(verify(file, "not the passphrase")).rejects.toMatchObject({
      code: "wrongPassphrase",
    });
    const whole = fs.readFileSync(file);
    const changed = Buffer.from(whole);
    changed[changed.length - 100] ^= 1;
    fs.writeFileSync(file, changed);
    await expect(verify(file)).rejects.toMatchObject({ code: "damaged" });
    fs.writeFileSync(file, whole.subarray(0, whole.length - 500));
    await expect(verify(file)).rejects.toMatchObject({ code: "damaged" });
    expect(leftovers()).not.toContainEqual(expect.stringMatching(/^verify-/));
  });

  it("refuses a backup without accounts", async () => {
    const db = openSqlite(server);
    db.pragma("foreign_keys = OFF");
    db.prepare("DELETE FROM users").run();
    db.close();
    const file = await backUp(server);
    await expect(verify(file)).rejects.toBeInstanceOf(VerifyProblem);
  });
});
