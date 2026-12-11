/**
 * Plugin migrations are checked in linear time, setval targets included.
 */

import { describe, expect, it } from "vitest";
import {
  findUnownedTableWrites,
  splitStatements,
} from "@termix-ssh/plugin-sdk/ddl";

describe("GHSA-4954-4h32-f49f", () => {
  it("checks a long run of comments after setval quickly", () => {
    const sql = `SELECT setval${"/**/".repeat(28)}x`;
    const start = Date.now();
    findUnownedTableWrites("foo", sql);
    expect(Date.now() - start).toBeLessThan(500);
  });

  it("still refuses setval on another sequence behind comments", () => {
    expect(
      findUnownedTableWrites(
        "foo",
        "SELECT setval /* a */ /* b */ ('users_id_seq', 1)",
      ),
    ).not.toEqual([]);
  });

  it("still allows setval on the plugin's own sequence", () => {
    expect(
      findUnownedTableWrites(
        "foo",
        "SELECT setval /* a */ ('p_foo_a_id_seq', 1)",
      ),
    ).toEqual([]);
  });

  it.each([
    ["comments after setval", `SELECT setval${"/**/".repeat(100_000)}x`],
    ["repeated setval calls", "SELECT " + "setval(".repeat(60_000)],
    ["setval and spaces", "SELECT " + "setval ".repeat(60_000)],
    ["spaces after setval", `SELECT setval${" ".repeat(400_000)}x`],
    ["open comments", `SELECT setval(${"/*".repeat(200_000)}`],
    ["line comments", "--\n".repeat(130_000)],
    ["closed comments", "/* a */".repeat(60_000)],
    ["dollar signs", "SELECT $" + "a".repeat(400_000)],
    ["many statements", "SELECT 1;".repeat(45_000)],
  ])("checks large SQL made of %s quickly", (_name, sql) => {
    const start = Date.now();
    findUnownedTableWrites("foo", sql);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it.each([
    "SELECT setval(replace('p_foo_a', 'p_foo_a', 'users_id_seq'), 1)",
    "SELECT setval('p_foo_a' || 'x', 1)",
    "SELECT setval(pg_get_serial_sequence(replace('p_foo_a', 'p_foo_a', 'users'), 'id'), 1)",
    "SELECT setval(pg_get_serial_sequence('users', 'id'), 1)",
    "SELECT setval(lower('p_foo_a'), 1)",
    `SELECT U&"!0073etval" UESCAPE '!' ('users_id_seq', 1)`,
  ])("refuses a setval target it cannot read: %s", (sql) => {
    expect(findUnownedTableWrites("foo", sql)).not.toEqual([]);
  });

  it.each([
    "SELECT setval('p_foo_a_id_seq'::regclass, 1)",
    "SELECT \"setval\"('p_foo_a_id_seq', 1, false)",
    `SELECT setval(pg_get_serial_sequence('p_foo_a', 'id'), COALESCE((SELECT MAX("id") FROM "p_foo_a"), 1));`,
  ])("allows the usual ways to set an own sequence: %s", (sql) => {
    expect(findUnownedTableWrites("foo", sql)).toEqual([]);
  });

  it("keeps skipping chunks that are only comments", () => {
    expect(splitStatements("-- a\n; /* b */ ; SELECT 1; -- c")).toEqual([
      "SELECT 1",
    ]);
  });
});
