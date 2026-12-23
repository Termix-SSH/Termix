import { describe, expect, it } from "vitest";
import {
  assertDatabaseNotTooOld,
  TOO_OLD_DATABASE_ERROR,
} from "../../../database/db/upgrade-guard.js";

const probe = (tables: string[], columns: string[] = []) => ({
  hasTable: (name: string) => tables.includes(name),
  hasColumn: (table: string, column: string) =>
    columns.includes(`${table}.${column}`),
});

describe("assertDatabaseNotTooOld", () => {
  it("refuses a database without the column 26.10.0 added", async () => {
    await expect(
      assertDatabaseNotTooOld(probe(["ssh_data", "sessions"])),
    ).rejects.toThrow(TOO_OLD_DATABASE_ERROR);
  });

  it("opens a database 26.10.0 has used", async () => {
    await expect(
      assertDatabaseNotTooOld(
        probe(["ssh_data", "sessions"], ["sessions.external_session_ref"]),
      ),
    ).resolves.toBeUndefined();
  });

  it("opens a new database", async () => {
    await expect(assertDatabaseNotTooOld(probe([]))).resolves.toBeUndefined();
  });

  it("names the image and the desktop installer to go through", () => {
    expect(TOO_OLD_DATABASE_ERROR).toContain(
      "ghcr.io/termix-ssh/termix:26.12.2",
    );
    expect(TOO_OLD_DATABASE_ERROR).toContain("/releases/tag/v26.12.2");
  });
});
