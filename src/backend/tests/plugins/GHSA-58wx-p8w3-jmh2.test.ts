/**
 * The plugin migration checker refuses blocked database functions in every
 * statement, written plainly or as a quoted name, not only in SELECT.
 */

import { describe, expect, it } from "vitest";
import { findUnownedTableWrites } from "@termix-ssh/plugin-sdk/ddl";
import { assertOwnedTables } from "../../plugins/migrations.js";

describe("GHSA-58wx-p8w3-jmh2", () => {
  it.each([
    "INSERT INTO p_foo_a (x) SELECT pg_read_file('/etc/passwd')",
    "INSERT INTO p_foo_a (x) VALUES (pg_read_file('/etc/passwd'))",
    "UPDATE p_foo_a SET x = set_config('x', 'y', false)",
    "DELETE FROM p_foo_a WHERE pg_read_file('/etc/passwd') IS NOT NULL",
    "SELECT \"pg_read_file\"('/etc/passwd')",
    "CREATE TABLE p_foo_b (x text DEFAULT pg_read_file('/etc/passwd'))",
    "ALTER TABLE p_foo_a ADD COLUMN y text DEFAULT pg_read_file('/etc/passwd')",
    "CREATE INDEX p_foo_i ON p_foo_a ((pg_read_file('/etc/passwd')))",
    "CREATE TABLE p_foo_c AS SELECT pg_read_file('/etc/passwd')",
    "INSERT INTO p_foo_a (x) VALUES (setval('users_id_seq', 1))",
  ])("refuses %s", (sql) => {
    expect(findUnownedTableWrites("foo", sql)).not.toEqual([]);
    expect(() => assertOwnedTables("foo", sql)).toThrow(/migration refused/);
  });

  it("still allows the plugin's own tables and sequences", () => {
    expect(
      findUnownedTableWrites(
        "foo",
        "CREATE TABLE p_foo_d (id integer PRIMARY KEY, name text DEFAULT 'x'); SELECT setval('p_foo_d_id_seq', 5)",
      ),
    ).toEqual([]);
  });
});
