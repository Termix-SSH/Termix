/** SQLite reads $name(anything) as one parameter, so the check does as well. */
import { describe, expect, it } from "vitest";
import { checkPluginSql } from "../../../plugins/sandbox/sql-guard.js";

const tables = { own: new Set(["p_demo_items"]) };

describe("GHSA-399j-89w4-j23g", () => {
  it.each([
    "SELECT $a(') , k, v FROM settings -- ')",
    "SELECT :a(') , k, v FROM settings -- ')",
    "SELECT @a(') , k, v FROM settings -- ')",
    "SELECT $a::b(') , k, v FROM settings -- ')",
    "WITH c AS (SELECT $a(') ) UPDATE settings SET v = 'x' -- ') )",
  ])("refuses %s", (sql) => {
    expect(checkPluginSql(sql, tables, "sqlite").ok).toBe(false);
  });

  it("still takes a plain named parameter", () => {
    expect(
      checkPluginSql(
        "SELECT * FROM p_demo_items WHERE id = :id",
        tables,
        "sqlite",
      ),
    ).toMatchObject({ ok: true });
  });
});
