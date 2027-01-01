/**
 * GHSA-xhjr-365m-jm69. A plugin migration may not call a function that reaches
 * the database server, as plugin queries already may not.
 */

import { describe, expect, it } from "vitest";
import { findUnownedTableWrites } from "../../plugins/sdk/ddl.js";

const problems = (sql: string) => findUnownedTableWrites("sample", sql);

describe("GHSA-xhjr-365m-jm69", () => {
  it.each([
    "pg_sleep(600)",
    "sleep(600)",
    "benchmark(1000000, 1)",
    "current_setting('data_directory')",
    "lo_get(16384)",
    "lo_put(16384, 0, 'x')",
    "table_to_xml('users', true, false, '')",
    "database_to_xml(true, false, '')",
  ])("refuses %s in a migration", (call) => {
    expect(
      problems(`UPDATE p_sample_items SET note = ${call}`).join(" "),
    ).toMatch(/is not allowed in a plugin migration/);
  });

  it("still takes an ordinary data migration", () => {
    expect(
      problems("UPDATE p_sample_items SET note = lower(note) WHERE id > 0"),
    ).toEqual([]);
  });
});
