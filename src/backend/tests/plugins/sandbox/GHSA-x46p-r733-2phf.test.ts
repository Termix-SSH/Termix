/**
 * The sandbox SQL check looks at every table a statement names, not only the
 * first one after each keyword.
 */
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { checkPluginSql } from "../../../plugins/sandbox/sql-guard.js";

const tables = {
  own: new Set(["p_demo_items", "p_demo_folders"]),
  readOnly: new Set(["users"]),
};
const dialects = ["sqlite", "postgres", "mysql"] as const;

describe("GHSA-x46p-r733-2phf", () => {
  it.each([
    "select * from p_demo_items, settings",
    "select * from p_demo_items a, settings b",
    'select * from "p_demo_items", "settings"',
    "select * from (values (1)) v, settings",
    "select * from (select 1) as x, settings",
    "select * from (p_demo_items, settings)",
    "select * from p_demo_items join (settings) on 1 = 1",
    "select * from p_demo_items join p_demo_folders on 1 = 1, settings",
    "select * from p_demo_items left join p_demo_folders using (id), settings",
    "select * from json_each('[]'), settings",
    "select * from p_demo_items where id in (select 1 from p_demo_folders, settings)",
    "select * from p_demo_items where exists ((select 1) union select k from settings)",
    "select * from p_demo_items cross join settings",
    "select * from p_demo_items natural join settings",
    "with settings as (select * from settings) select * from settings",
    "with a as (select * from settings), settings as (select 1) select * from a",
    "select * from (with settings as (select 1) select * from settings) x, settings",
    "with settings as (select 1) update settings set v = 1",
    "with settings as (select 1) delete from settings",
    "with settings as (select 1) insert into settings values (1)",
    "update p_demo_items, settings set settings.v = 'x'",
    "update p_demo_items join settings on 1 = 1 set settings.v = 'x'",
    "update p_demo_items join users on 1 = 1 set users.is_admin = 1",
    "delete settings from p_demo_items join settings on 1 = 1",
    "delete from p_demo_items, settings using p_demo_items join settings",
    "delete from p_demo_items using p_demo_items join settings on true",
    "delete from p_demo_items using settings",
    "select * from 'settings'",
    "select * from p_demo_items straight_join settings",
    "select * from p_demo_items a settings",
  ])("refuses %s", (sql) => {
    for (const dialect of dialects) {
      expect(
        checkPluginSql(sql, tables, dialect).ok,
        `${dialect}: ${sql}`,
      ).toBe(false);
    }
  });

  it.each([
    "select * from p_demo_items, p_demo_folders",
    "select * from p_demo_items a, users b where a.user_id = b.id",
    "select * from p_demo_items join p_demo_folders on 1 = 1, users",
    "select * from (select 1) as x, p_demo_items",
    "select * from (p_demo_items, p_demo_folders)",
    "with mine as (select * from p_demo_items) select * from mine, users",
    "with recursive t(n) as (select 1 union all select n + 1 from t where n < 3) select * from t",
    "delete from p_demo_items using p_demo_folders where p_demo_items.id = p_demo_folders.id",
    "select extract(year from created_at) from p_demo_items",
    "select substring(name from 2) from p_demo_items",
    "select * from p_demo_items where a is distinct from b",
    "update p_demo_items set name = (select username from users limit 1)",
  ])("still allows %s", (sql) => {
    const dialect =
      sql.includes("distinct") || sql.includes("using") ? "postgres" : "sqlite";
    expect(checkPluginSql(sql, tables, dialect).ok, sql).toBe(true);
  });

  it("refuses every shape that reads core's settings on a real database", () => {
    const db = new Database(":memory:");
    db.exec(
      "create table settings (k text, v text); insert into settings values ('reset_code_admin', '123456');" +
        "create table p_demo_items (id integer primary key)",
    );
    for (const sql of [
      "select * from p_demo_items, settings",
      "select * from (values (1)) v, settings",
      "select * from 'settings'",
      "select * from (select 1) x, (settings)",
      "with settings as (select 1) update settings set v = 'x'",
    ]) {
      const statement = db.prepare(sql);
      if (statement.reader) statement.all();
      else statement.run();
      expect(checkPluginSql(sql, tables, "sqlite").ok, sql).toBe(false);
    }
    db.close();
  });
});
