import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CREATE_TABLES } from "../../database/db/sqlite-tables.js";
import { isTermixTable } from "../../server-backup/tables.js";

const root = path.resolve(import.meta.dirname, "../../../..");

function tablesMadeBy(sql: string): string[] {
  return [
    ...sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?["`]?([A-Za-z0-9_]+)/gi),
  ].map(([, name]) => name);
}

describe("which tables are Termix's", () => {
  it("knows every table a core migration ever made", () => {
    const names = tablesMadeBy(CREATE_TABLES);
    for (const dialect of ["postgres", "mysql"]) {
      const dir = path.join(root, "drizzle", dialect);
      for (const file of fs.readdirSync(dir)) {
        if (!file.endsWith(".sql")) continue;
        names.push(
          ...tablesMadeBy(fs.readFileSync(path.join(dir, file), "utf8")),
        );
      }
    }
    expect(names.length).toBeGreaterThan(100);
    expect([...new Set(names)].filter((name) => !isTermixTable(name))).toEqual(
      [],
    );
  });

  it("leaves tables of other software alone", () => {
    expect(isTermixTable("wp_posts")).toBe(false);
    expect(isTermixTable("customers")).toBe(false);
  });
});
