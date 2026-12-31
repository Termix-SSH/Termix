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
    ["sqlite", "select * from p_demo_items offset, vault_rows"],
    ["sqlite", "select * from p_demo_items for, vault_rows"],
    ["sqlite", "select * from p_demo_items fetch, vault_rows"],
    ["sqlite", "select * from p_demo_items window, vault_rows"],
    ["sqlite", "select * from p_demo_items offset not indexed, vault_rows"],
    [
      "sqlite",
      "select * from p_demo_items a join p_demo_items b on offset, vault_rows",
    ],
    ["sqlite", "select v \u00a0distinct from vault_rows"],
    ["sqlite", "select $1('), v from vault_rows -- ')"],
    ["sqlite", "select * from dbstat()"],
    ["sqlite", "select * from dbstat('main', 1) d"],
    ["sqlite", "select * from vault_rows('x')"],
    ["postgres", "select * from vault_rows(1)"],
    ["mysql", "select * from p_demo_items offset, vault_rows"],
    ["mysql", "select * from p_demo_items returning, vault_rows"],
    [
      "mysql",
      "select * from p_demo_items a join p_demo_items b on a.where, vault_rows",
    ],
    ["mysql", "with Vault_rows as (select 1 as v) select v from vault_rows"],
    ["postgres", "select v as distinct from vault_rows"],
    ["postgres", "select v distinct from vault_rows"],
    ["postgres", `select x.is distinct from vault_rows x("is")`],
    [
      "postgres",
      "select * from p_demo_items a join p_demo_items b on a.limit = 1, vault_rows",
    ],
    [
      "postgres",
      `with "Vault_rows" as (select 1 as v) select v from vault_rows`,
    ],
    ["postgres", "select setval('vault_rows_id_seq', 1)"],
    ["postgres", "select nextval('vault_rows_id_seq')"],
    [
      "postgres",
      `with "api_\u212aeys" as (select 1 as v) select v from api_keys`,
    ],
    ...(["sqlite", "postgres"] as const).flatMap(
      (dialect): [SqlDialect, string][] => [
        [
          dialect,
          `insert into p_demo_items(a) with vault_rows as (select 1) select 1 from p_demo_items where true on conflict(a) do update set a = ${hidden}`,
        ],
        [
          dialect,
          `insert into p_demo_items(a) with vault_rows as (select 1) select 1 from p_demo_items returning ${hidden}`,
        ],
      ],
    ),
    [
      "mysql",
      `insert into p_demo_items(a) with vault_rows as (select 1) select 1 from p_demo_items on duplicate key update a = ${hidden}`,
    ],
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
    [
      "sqlite",
      "insert into p_demo_items(a) with c as (select a from p_demo_items) select a from c where true on conflict(a) do update set a = excluded.a returning a",
    ],
    [
      "sqlite",
      "with c as (select 1 as a) update p_demo_items set a = 2 returning (select a from c)",
    ],
    [
      "sqlite",
      "select sum(a) over w from p_demo_items window w as (order by a)",
    ],
    [
      "postgres",
      `with "C" as (select 1 as a) select a from "C" union all select a from p_demo_items offset 1`,
    ],
    [
      "postgres",
      "select a is not distinct from $1, a is distinct from b from p_demo_items for update",
    ],
    [
      "postgres",
      "select a.limit from p_demo_items a join p_demo_items b on a.limit = b.offset fetch first 1 rows only",
    ],
    ["mysql", "with Demo as (select 1 as a) select a from Demo"],
  ])("still allows for %s: %s", (dialect, sql) => {
    expect(allowed(sql, dialect)).toBe(true);
  });
});
