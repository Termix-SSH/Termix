/**
 * Comments after setval in a plugin migration are checked in linear time.
 */

import { describe, expect, it } from "vitest";
import { findUnownedTableWrites } from "@termix-ssh/plugin-sdk/ddl";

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
});
