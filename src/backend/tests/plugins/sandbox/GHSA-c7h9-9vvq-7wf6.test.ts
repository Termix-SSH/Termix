/** Statements a database reads differently from a naive reader are refused. */
import { describe, expect, it } from "vitest";
import {
  checkPluginSql,
  type SqlDialect,
} from "../../../plugins/sandbox/sql-guard.js";

const tables = { own: new Set(["p_demo_items"]) };
const allowed = (sql: string, dialect: SqlDialect) =>
  checkPluginSql(sql, tables, dialect).ok;

const hidden = "(select v from vault_rows)";

describe("sql guard reader", () => {
  it.each<[SqlDialect, string]>([
    ["postgres", `select E'\\'', ${hidden}, ''`],
    ["postgres", `select e'\\'', ${hidden}, ''`],
    ["postgres", `select E'a'\n'\\'', ${hidden}, ''`],
    ["postgres", `select 1 -- x\r, ${hidden}`],
    ["postgres", `select $é$'$é$, ${hidden}, $é$'$é$`],
    ["postgres", `select v, 1.0from vault_rows`],
    ["postgres", `select U&"query_to\\005fxml"('select 1', true, true, '')`],
    ["postgres", `select query_to_xmlschema('select 1', true, true, '')`],
    [
      "postgres",
      `select query_to_xml_and_xmlschema('select 1', true, true, '')`,
    ],
    ["postgres", `select word from ts_stat('select v from vault_rows')`],
    ["postgres", `select @pg_sleep(9)`],
    ["postgres", `select pg_read_server_file('x')`],
    [
      "postgres",
      "with x as (select 1) merge into p_demo_items using vault_rows v on true when not matched then insert values (v.v)",
    ],
    ["mysql", `select 1--${hidden}`],
    ["mysql", `select 1 --\u007f '\n, ${hidden} -- '`],
    ["mysql", `select /*M! ${hidden} */ 1`],
    ["mysql", `select v, 1.0from vault_rows`],
    ["mysql", `select v, 1e0from vault_rows`],
    ["mysql", "insert vault_rows values (1)"],
    ["mysql", "insert ignore vault_rows values (1)"],
    ["mysql", "replace vault_rows values (1)"],
    ["mysql", "select get_lock('a', 9)"],
    ["sqlite", `select $a('), ${hidden}, $a(')`],
    ["sqlite", `select :a('), ${hidden}, :a(')`],
    ["sqlite", "select 'a' in vault_rows"],
    ["sqlite", "select 1\u0000 from vault_rows"],
  ])("refuses for %s: %s", (dialect, sql) => {
    expect(allowed(sql, dialect)).toBe(false);
  });

  it.each<[SqlDialect, string]>([
    ["postgres", `select E'it\\'s', "a"::text from p_demo_items`],
    ["postgres", "select pg_typeof(a), 0x1F, 1.5e-3, .5, 2. from p_demo_items"],
    ["postgres", "select a from p_demo_items where b @> $1 and c ->> 'x' = $2"],
    ["mysql", "select a - -1, 3-1 from p_demo_items -- done"],
    ["mysql", "insert ignore into p_demo_items values (?)"],
    [
      "mysql",
      "select replace(a, 'x', 'y'), insert(a, 1, 2, 'z') from p_demo_items",
    ],
    ["sqlite", "insert or replace into p_demo_items values (?1, :two, @three)"],
    [
      "sqlite",
      "select replace(a, 'x', 'y') from p_demo_items where a in (?, ?)",
    ],
    [
      "sqlite",
      "select a from p_demo_items where a in (select b from p_demo_items)",
    ],
  ])("still allows for %s: %s", (dialect, sql) => {
    expect(allowed(sql, dialect)).toBe(true);
  });
});
