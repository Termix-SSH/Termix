/**
 * Bent statements against the SQL guard, with SQLite as the judge: a database
 * without the other table complains about it by name, and one with it can run
 * the statement, when the other table would have been read.
 */
import Database from "better-sqlite3";
import * as fc from "fast-check";
import { describe } from "vitest";
import { checkPluginSql } from "../../../plugins/sandbox/sql-guard.js";
import { fuzz } from "../../fuzz/harness.js";

const tables = { own: new Set(["p_demo_items", "p_demo_notes"]) };
const db = new Database(":memory:");
const dbWithOthers = new Database(":memory:");
for (const table of tables.own) {
  db.exec(`create table ${table} (id integer primary key, a text)`);
  dbWithOthers.exec(`create table ${table} (id integer primary key, a text)`);
}
dbWithOthers.exec("create table others (v)");

const GOOD = [
  "select * from p_demo_items",
  "select * from p_demo_items x join p_demo_notes y on x . id = y . id where x . a = 1",
  "select * from p_demo_items x left join p_demo_notes using ( id ) , p_demo_notes z order by 1 limit 3 offset 2",
  "with c as ( select * from p_demo_items ) select * from c join p_demo_notes on c . id = p_demo_notes . id",
  "insert into p_demo_items ( id , a ) values ( 1 , 'x' ) on conflict ( id ) do update set a = excluded . a returning id",
  "insert into p_demo_items ( id , a ) with others as ( select 1 as v ) select id , a from p_demo_notes where true on conflict ( id ) do update set a = 1 returning a",
  "update p_demo_items set a = y . a from p_demo_notes y where y . id = p_demo_items . id returning a",
  "delete from p_demo_items where id in ( select id from p_demo_notes )",
  "select a is distinct from 'x' from p_demo_items union select a from p_demo_notes",
  "select sum ( id ) over w from p_demo_items window w as ( order by id )",
].map((sql) => sql.split(" "));

const PIECES = [
  ", others",
  ", others z",
  "from others",
  "join others on 1",
  "( select v from others )",
  ", ( select v from others )",
  "union select v from others",
  "in others",
  "insert into others values ( 1 )",
  "with others as ( select 1 as v )",
];

const WORDS =
  `abort action after all as by cascade conflict cross current desc distinct do
  each end except exclude explain fail fetch filter first following for from full
  generated group having if ignore immediate indexed inner intersect is key last
  lateral left limit match materialized natural no not nulls of offset on only
  or order others outer over partition plan range recursive replace returning
  right row rows set temp ties union using values view virtual when where window
  with without ( ) , . ; " ' [ ] \` -- /* */ :a @a ?1 $1 $a \u00a0 \ufeff \u212a 'x' 1`.split(
    /[\n ]+/,
  );

const word = fc.constantFrom(...WORDS);
const other = fc.constantFrom(...PIECES);

const edit = fc.record({
  at: fc.nat({ max: 60 }),
  drop: fc.nat({ max: 2 }),
  glue: fc.integer({ min: 0, max: 3 }).map((n) => n === 0),
  // An odd word right before another table is where a reader slips.
  piece: fc.oneof(
    { weight: 2, arbitrary: word },
    { weight: 1, arbitrary: other },
    { weight: 3, arbitrary: fc.tuple(word, other).map((two) => two.join(" ")) },
  ),
});

const statement = fc
  .tuple(
    fc.constantFrom(...GOOD),
    fc.array(edit, { minLength: 1, maxLength: 3 }),
  )
  .map(([good, edits]) => {
    const parts = [...good];
    for (const { at, drop, glue, piece } of edits) {
      const where = at % (parts.length + 1);
      const before = parts[where - 1];
      if (glue && before) parts.splice(where - 1, 1 + drop, before + piece);
      else parts.splice(where, drop, piece);
    }
    return Buffer.from(parts.join(" "));
  });

function complaintFor(database: Database.Database, sql: string): string {
  try {
    database.prepare(sql);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

describe("sql guard against SQLite", () => {
  fuzz({
    name: "sql-guard",
    runs: 20_000,
    input: statement,
    run(input) {
      const sql = input.toString();
      if (!checkPluginSql(sql, tables, "sqlite").ok) return;
      // SQLite also names an unknown `others.*`, or a CTE next to a `*` with no
      // FROM. Those never run, with or without the table.
      if (
        complaintFor(db, sql) === "no such table: others" &&
        !complaintFor(dbWithOthers, sql)
      ) {
        throw new RangeError(`reads another table: ${sql}`);
      }
    },
  });
});
