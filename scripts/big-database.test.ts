import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { compareCounts } from "./big-database/compare.mjs";
import { CHART_HOST, fillOnline, seededRandom } from "./big-database/fill.mjs";
import { openStore } from "./big-database/store.mjs";

describe("big database check", () => {
  it("names every table that lost rows", () => {
    const before = { hosts: 5000, sessions: 4, settings: 9, empty: 0, gone: 2 };
    expect(
      compareCounts(before, { hosts: 4999, sessions: 0, settings: 8, more: 1 }),
    ).toEqual([
      "hosts had 5000 rows and has 4999",
      "gone had 2 rows and has no table",
    ]);
    expect(
      compareCounts({ hosts: 1, users: 2 }, { hosts: 1, users: 3 }),
    ).toEqual([]);
  });

  it("makes the same rows on every run", () => {
    const take = (seed: number) => {
      const random = seededRandom(seed);
      return Array.from({ length: 5 }, () => random());
    };
    expect(take(1)).toEqual(take(1));
    expect(take(1)).not.toEqual(take(2));
    expect(take(1).every((value) => value >= 0 && value < 1)).toBe(true);
  });

  it("writes in batches, continues the ids and counts every table", async () => {
    const db = new Database(":memory:");
    db.exec(
      `CREATE TABLE ssh_data (id integer primary key, name text);
       CREATE TABLE p_host_status_changes (id integer primary key, host_id integer, ts text, state text, down_share real);
       INSERT INTO ssh_data VALUES (7, '${CHART_HOST}');`,
    );
    const store = await openStore("sqlite", db);
    const now = Date.UTC(2026, 11, 24);
    await fillOnline(store, now);
    expect(await store.counts()).toEqual({
      ssh_data: 1,
      p_host_status_changes: 2160,
    });
    expect(await store.nextId("p_host_status_changes")).toBe(2161);
    const [first] = await store.all(
      "SELECT host_id, ts, state FROM p_host_status_changes ORDER BY ts",
    );
    expect(first).toEqual({
      host_id: 7,
      ts: "2026-09-25 00:00:00",
      state: "online",
    });
    await store.close();
  });
});
