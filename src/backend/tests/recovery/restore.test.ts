import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../../recovery/cli.js";
import { parseRestoreArgs } from "../../recovery/restore.js";
import { applyRestore, finishRestore } from "../../server-backup/swap.js";
import {
  backUp,
  fillSqlite,
  makeServer,
  openSqlite,
  PASSPHRASE,
  readSqlite,
  STRANGE,
  runAs,
  VERSION,
  writeFiles,
  type TestServer,
} from "../server-backup/support.js";

vi.mock("../../utils/app-version.js", () => ({
  getLocalVersion: () => VERSION,
}));

let from: TestServer;
let to: TestServer;
let secrets: string;
let said: string[];

const secret = (name: string, text: string) => {
  const file = path.join(secrets, name);
  fs.writeFileSync(file, text);
  return file;
};

beforeEach(async () => {
  // The command loads the settings file into the environment.
  for (const name of ["ENCRYPTION_KEY", "DATABASE_KEY", "JWT_SECRET"]) {
    vi.stubEnv(name, undefined);
  }
  from = makeServer();
  to = makeServer();
  secrets = fs.mkdtempSync(path.join(os.tmpdir(), "termix-secrets-"));
  said = [];
  vi.spyOn(console, "log").mockImplementation((line) => void said.push(line));
  vi.spyOn(console, "error").mockImplementation((line) => void said.push(line));
  runAs(from);
  await fillSqlite(from);
  writeFiles(from);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const dir of [from.dir, to.dir, secrets]) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function restore(file: string, ...more: string[]): Promise<number> {
  runAs(to);
  return main(
    [
      "restore",
      file,
      "--passphrase-file",
      secret("passphrase", `${PASSPHRASE}\n`),
      ...more,
    ],
    { dataDir: to.dir },
  );
}
const marker = async () =>
  (await readSqlite(to)).settings.find(({ key }) => key === "1")?.value;

// Each case makes and reads back a sealed backup, slow on a busy machine.
describe("termix-recover restore", { timeout: 30_000 }, () => {
  it("reads its arguments", () => {
    expect(parseRestoreArgs(["a", "--replace"])).toEqual({
      command: "restore",
      file: "a",
      replace: true,
    });
    expect(
      parseRestoreArgs(["--passphrase-file", "p", "a", "--key-file", "k"]),
    ).toEqual({
      command: "restore",
      file: "a",
      passphraseFile: "p",
      keyFile: "k",
    });
    for (const wrong of [[], ["a", "b"], ["a", "--force"], ["--replace"]]) {
      expect(parseRestoreArgs(wrong)).toBeNull();
    }
  });

  it("puts a backup on an empty server", async () => {
    expect(await restore(await backUp(from))).toBe(0);
    expect(said.join("\n")).toContain("Restart Termix now");
    expect(applyRestore(to.dir, { countTry: true })).toBe("swapped");
    expect(await marker()).toBe(STRANGE);
    expect(finishRestore(to.dir)).toMatchObject({ by: "recovery command" });
  });

  it("replaces a server in use only when told to, and keeps its data", async () => {
    const file = await backUp(from);
    runAs(to);
    await fillSqlite(to);
    const live = openSqlite(to);
    live.prepare("UPDATE settings SET value = 'old' WHERE key = '1'").run();
    live.close();

    expect(await restore(file)).toBe(1);
    expect(said.join("\n")).toContain("--replace");
    expect(applyRestore(to.dir, { countTry: true })).toBe("none");
    expect(await marker()).toBe("old");

    expect(await restore(file, "--replace")).toBe(0);
    applyRestore(to.dir, { countTry: true });
    expect(await marker()).toBe(STRANGE);
    finishRestore(to.dir);
    const [kept] = fs.readdirSync(path.join(to.dir, "backups"));
    expect(kept).toMatch(/^replaced-/);
    expect(fs.readdirSync(path.join(to.dir, "backups", kept))).toContain(
      "db.sqlite.pages",
    );
  });

  it("does not take a database it can't read for an empty one", async () => {
    const file = await backUp(from);
    for (const name of ["db.sqlite.pages", "db.sqlite.encrypted"]) {
      fs.writeFileSync(path.join(to.dir, name), "something else");
      expect(await restore(file)).toBe(1);
      fs.rmSync(path.join(to.dir, name));
    }
  });

  it("asks for the key when the backup came without it", async () => {
    vi.stubEnv("ENCRYPTION_KEY", from.encryptionKey.toString("hex"));
    fs.writeFileSync(path.join(from.dir, ".env"), "");
    const file = await backUp(from);
    vi.stubEnv("ENCRYPTION_KEY", undefined);
    expect(await restore(file)).toBe(1);
    expect(said.join("\n")).toContain("--key-file");
    const key = secret("key", from.encryptionKey.toString("hex"));
    expect(await restore(file, "--key-file", key)).toBe(0);
  });

  it("says why and changes nothing when the file is no good", async () => {
    expect(await restore(path.join(secrets, "missing"))).toBe(1);
    expect(await restore(secret("other", "x".repeat(500)))).toBe(1);
    expect(said.at(-1)).toBe("Nothing was changed.");
    expect(await main(["restore"], { dataDir: to.dir })).toBe(2);
  });
});
