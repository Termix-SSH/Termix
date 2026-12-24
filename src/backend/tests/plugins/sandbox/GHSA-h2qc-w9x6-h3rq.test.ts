/** SQLite reads a table named after IN, whatever way its name is quoted. */
import { describe, expect, it } from "vitest";
import { checkPluginSql } from "../../../plugins/sandbox/sql-guard.js";

const tables = { own: new Set(["p_demo_items"]) };

describe("GHSA-h2qc-w9x6-h3rq", () => {
  it.each([
    "select * from (select 1) a, (select 2) b on 1, settings",
    "select * from p_demo_items a, p_demo_items b on 1, settings",
    "select * from p_demo_items a on 1, settings",
    "select * from p_demo_items a on 1 join p_demo_items b on 1, settings",
    "select * from (p_demo_items a, p_demo_items b on 1, settings)",
    "select * from p_demo_items a join p_demo_items b on 1, p_demo_items c on 1, settings",
    "select * from (select 1 conflict) a, p_demo_items b on conflict, settings",
    "select * from (select 1 duplicate) a, p_demo_items b on duplicate, settings",
    "select * from p_demo_items a, p_demo_items b using (id), settings",
    "with id as (select 1) select * from p_demo_items a, p_demo_items b using (id), settings",
    "update p_demo_items set v = (select 1 from (select 1) a, (select 2) b on 1, settings)",
    "select 1 from p_demo_items where ('a', 'x') in settings",
    "select 1 where 1 in users",
    "select 1 where 1 in main.users",
    'select 1 where 1 in "users"',
    "select 1 where 1 in 'users'",
    "select 1 where 1 in [users]",
    "select 1 where 1 in `users`",
    "select 1 where 1 not in 'users'",
    "select 1 where 1 in /* x */ 'users'",
    "update p_demo_items set v = 1 where ('a', 'x') in 'settings'",
  ])("refuses %s", (sql) => {
    expect(checkPluginSql(sql, tables, "sqlite").ok).toBe(false);
  });

  it.each([
    "select * from p_demo_items a join p_demo_items b on a.id = b.id, p_demo_items c",
    "insert into p_demo_items select * from p_demo_items where true on conflict (id) do update set a = 1, b = 2",
    "insert into p_demo_items select * from p_demo_items on conflict do nothing",
    "select * from p_demo_items where id in (1, 2)",
    "select * from p_demo_items where id not in (?, ?)",
    "select * from p_demo_items where id in (select id from p_demo_items)",
  ])("still runs %s", (sql) => {
    expect(checkPluginSql(sql, tables, "sqlite")).toMatchObject({ ok: true });
  });
});
