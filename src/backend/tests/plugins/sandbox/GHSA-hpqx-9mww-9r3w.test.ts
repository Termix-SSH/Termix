/** MySQL takes INSERT and REPLACE without INTO, so the table is checked there too. */
import { describe, expect, it } from "vitest";
import { checkPluginSql } from "../../../plugins/sandbox/sql-guard.js";

const tables = {
  own: new Set(["p_demo_items"]),
  readOnly: new Set(["users"]),
};

describe("GHSA-hpqx-9mww-9r3w", () => {
  it.each([
    "INSERT settings (k, v) VALUES ('x', 'y')",
    "REPLACE settings VALUES ('x', 'y')",
    "INSERT users (id) VALUES ('x')",
    "INSERT IGNORE settings (k) VALUES ('x')",
    "INSERT LOW_PRIORITY IGNORE `settings` (k) VALUES ('x')",
    "INSERT HIGH_PRIORITY users SET is_admin = 1",
    "REPLACE DELAYED settings SET v = 1",
    "INSERT /* x */ settings VALUES (1)",
  ])("refuses %s", (sql) => {
    expect(checkPluginSql(sql, tables, "mysql").ok).toBe(false);
  });

  it("still writes the plugin's own table", () => {
    expect(
      checkPluginSql(
        "INSERT INTO p_demo_items (id) VALUES (1)",
        tables,
        "mysql",
      ),
    ).toMatchObject({ ok: true });
  });
});
