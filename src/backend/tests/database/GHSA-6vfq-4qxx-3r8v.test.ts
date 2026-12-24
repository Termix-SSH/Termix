import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, expect, it } from "vitest";
import { openImportFile } from "../../database/import-file.js";

const dir = mkdtempSync(join(tmpdir(), "termix-import-file-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function made(sql: string): string {
  const file = join(dir, `${Math.random()}.sqlite`);
  const db = new Database(file);
  db.exec(sql);
  db.close();
  return file;
}

it("opens a plain export", () => {
  const db = openImportFile(
    made(
      "CREATE TABLE ssh_data (id INTEGER PRIMARY KEY AUTOINCREMENT, ip TEXT);\
      INSERT INTO ssh_data (ip) VALUES ('10.0.0.1');\
      CREATE INDEX i ON ssh_data (ip);",
    ),
  );
  expect(db.prepare("SELECT ip FROM ssh_data").all()).toEqual([
    { ip: "10.0.0.1" },
  ]);
  db.close();
});

it.each([
  [
    "a view that never ends",
    "CREATE VIEW ssh_data AS WITH RECURSIVE n(id) AS (SELECT 1 UNION ALL SELECT id + 1 FROM n) SELECT id FROM n",
  ],
  [
    "a computed column",
    "CREATE TABLE ssh_data (id INTEGER, ip TEXT AS (hex(zeroblob(1000))))",
  ],
  ["a virtual table", "CREATE VIRTUAL TABLE ssh_data USING fts5(ip)"],
  [
    "too many columns",
    `CREATE TABLE ssh_data (${Array.from({ length: 201 }, (_, i) => `c${i}`).join(", ")})`,
  ],
])("refuses %s", (_name, sql) => {
  expect(() => openImportFile(made(sql))).toThrow(/not a Termix export/);
});

it("does not run a check rule of the file", () => {
  const file = made(
    "PRAGMA ignore_check_constraints = ON;\
     CREATE TABLE ssh_data (id INTEGER CHECK (id < 0));\
     INSERT INTO ssh_data VALUES (1);",
  );
  openImportFile(file).close();
});

it("the import route opens its upload this way", () => {
  expect(
    readFileSync(join(__dirname, "../../database/import-routes.ts"), "utf8"),
  ).not.toMatch(/new Database\(/);
});
