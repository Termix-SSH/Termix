import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  isEncryptedDatabaseFile,
  readEncryptedFile,
} from "../../database/database-file-encryption.js";
import { TOO_OLD_DATABASE_ERROR } from "../../database/db/upgrade-guard.js";
import { sealDatabase } from "../fixtures/sealed-database.js";

const key = Buffer.alloc(32, 1);
let file: string;

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-dbfile-"));
  file = path.join(dir, "db.sqlite.encrypted");
});
afterEach(() =>
  fs.rmSync(path.dirname(file), { recursive: true, force: true }),
);

describe("the header of db.sqlite.encrypted", () => {
  it("says where the sealed database is", () => {
    sealDatabase(Buffer.from("SQLite format 3"), file, key);
    const { offset, size } = readEncryptedFile(file);
    expect(size).toBe(15);
    expect(offset + size).toBe(fs.statSync(file).size);
    expect(isEncryptedDatabaseFile(file)).toBe(true);
  });

  it("refuses a file that was cut off", () => {
    sealDatabase(Buffer.from("abc"), file, key);
    fs.truncateSync(file, fs.statSync(file).size - 1);
    expect(() => readEncryptedFile(file)).toThrow("size mismatch");
  });

  it("refuses unknown versions and algorithms", () => {
    sealDatabase(Buffer.from("x"), file, key, { version: "v9" });
    expect(() => readEncryptedFile(file)).toThrow(
      "Unsupported encryption version",
    );
    expect(isEncryptedDatabaseFile(file)).toBe(false);
    sealDatabase(Buffer.from("x"), file, key, { algorithm: "aes-128-cbc" });
    expect(() => readEncryptedFile(file)).toThrow("Unsupported algorithm");
    expect(isEncryptedDatabaseFile(file)).toBe(false);
  });

  it.each([
    ["empty", Buffer.alloc(0)],
    ["two bytes", Buffer.from([1, 2])],
    ["no header", Buffer.from([0, 0, 0, 0, 1, 2, 3])],
    ["a huge header", Buffer.from([255, 255, 255, 255, 1])],
    ["not JSON", Buffer.from([0, 0, 0, 3, 65, 66, 67])],
    ["plain text", Buffer.from("just some text")],
  ])("refuses a file that is no database: %s", (_name, bytes) => {
    fs.writeFileSync(file, bytes);
    expect(() => readEncryptedFile(file)).toThrow("not a valid encrypted file");
    expect(isEncryptedDatabaseFile(file)).toBe(false);
  });

  it("refuses a missing file", () => {
    expect(() => readEncryptedFile(file)).toThrow("Could not read database");
    expect(isEncryptedDatabaseFile(file)).toBe(false);
  });

  it("names the way out for files from before 26.10", () => {
    fs.writeFileSync(file, Buffer.from("raw sealed bytes"));
    fs.writeFileSync(`${file}.meta`, "{}");
    expect(() => readEncryptedFile(file)).toThrow(TOO_OLD_DATABASE_ERROR);
    expect(isEncryptedDatabaseFile(file)).toBe(true);
    fs.rmSync(`${file}.meta`);
    sealDatabase(Buffer.from("x"), file, key, { version: "v1" });
    expect(() => readEncryptedFile(file)).toThrow(TOO_OLD_DATABASE_ERROR);
  });
});
