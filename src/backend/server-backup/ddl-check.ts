/**
 * A backup carries the statements that make its tables. They are read back
 * from a file, so before one runs it has to look like what a backup writes: a
 * single CREATE TABLE, CREATE INDEX or foreign key, with nothing in it that
 * reads data, calls an unknown function or names a file or another server.
 */

import type { DatabaseDialect } from "../database/db/dialect.js";
import { BackupProblem } from "./problem.js";

const NAME = `(?:"[A-Za-z0-9_]+"|\`[A-Za-z0-9_]+\`|[A-Za-z0-9_]+)`;

const TABLE = new RegExp(`^CREATE TABLE (?:IF NOT EXISTS )?${NAME} ?\\(`, "i");
const INDEX = new RegExp(
  `^CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?${NAME} ON ${NAME} ?[(U]`,
  "i",
);
const CONSTRAINT = new RegExp(
  `^ALTER TABLE ${NAME} ADD CONSTRAINT ${NAME} FOREIGN KEY ?\\(`,
  "i",
);

// Names are quoted on MySQL, so these can only be the words themselves there.
const REFUSED: Record<Exclude<DatabaseDialect, "sqlite">, RegExp> = {
  postgres:
    /\b(select|inherits|tablespace|partition by|partition of|generated)\b/i,
  mysql:
    /\b(select|directory|connection|tablespace|partition|union|virtual|stored)\b/i,
};

/** Words that may stand right before a bracket. */
const BEFORE_BRACKET = new Set(
  (
    "key unique references check default on values in and or not index " +
    "varchar char character varying text numeric decimal double int integer tinyint smallint " +
    "mediumint bigint timestamp time datetime enum set varbinary binary bit " +
    "current_timestamp now lower upper coalesce length btree constraint"
  ).split(" "),
);

/** The statement with every quoted text emptied, so its content is not read as SQL. */
function withoutText(statement: string): string | null {
  let out = "";
  for (let i = 0; i < statement.length; i++) {
    const ch = statement[i];
    if (ch === "'") {
      let end = i + 1;
      for (; end < statement.length; end++) {
        // A backslash hides a quote on MySQL only, so it is not allowed near one.
        if (statement[end] === "\\") return null;
        if (statement[end] !== "'") continue;
        if (statement[end + 1] !== "'") break;
        end++;
      }
      if (end >= statement.length) return null;
      out += "''";
      i = end;
      continue;
    }
    if (ch === '"' || ch === "`") {
      const end = statement.indexOf(ch, i + 1);
      const name = statement.slice(i + 1, end);
      if (end === -1 || !/^[A-Za-z0-9_$.-]+$/.test(name)) return null;
      out += `${ch}q${ch}`;
      i = end;
      continue;
    }
    out += ch;
  }
  return out;
}

function stripComments(statement: string): string {
  // Termix's own SQLite tables have comments, which SQLite keeps. Quoted text
  // is matched first so a "--" inside it stays.
  return statement.replace(
    /'(?:[^']|'')*'|"[^"]*"|`[^`]*`|--[^\n]*/g,
    (part) => (part.startsWith("--") ? " " : part),
  );
}

export function assertSafeDdl(
  statement: unknown,
  dialect: DatabaseDialect,
  kind: "table" | "after",
): asserts statement is string {
  const refuse = (): never => {
    throw new BackupProblem(
      "unsafeContent",
      "The backup holds a table definition Termix would not write",
    );
  };
  if (typeof statement !== "string" || statement.length > 200_000) refuse();
  const source = statement as string;
  const flat = (dialect === "sqlite" ? stripComments(source) : source)
    .replace(/\s+/g, " ")
    .trim();
  const allowed = kind === "table" ? [TABLE] : [INDEX, CONSTRAINT];
  if (!allowed.some((shape) => shape.test(flat))) refuse();
  if (dialect === "sqlite") {
    // It only ever runs in a new file of its own, one statement at a time.
    if (/\bas select\b/i.test(flat)) refuse();
    return;
  }
  const bare = withoutText(flat);
  if (bare === null) refuse();
  const text = bare as string;
  if (/;|\/\*|\*\/|\$\$|\\|@@|\0|--|#/.test(text)) refuse();
  if (REFUSED[dialect].test(text)) refuse();
  if (dialect === "mysql" && kind === "table") {
    const engine = /\bengine ?= ?(\w+)/i.exec(text);
    if (!engine || !/^innodb$/i.test(engine[1])) refuse();
  }
  // After ON <table> or REFERENCES <table> a bracket opens a column list.
  const calls = text
    .replace(
      new RegExp(`\\b(on|references|table|index|exists) ${NAME} ?\\(`, "gi"),
      " (",
    )
    // A word is only tried from where it starts, so a long one stays quick.
    .matchAll(/(?<![A-Za-z0-9_.])[0-9.]*([A-Za-z_][A-Za-z0-9_.]*) ?\(/g);
  for (const [, word] of calls) {
    if (!BEFORE_BRACKET.has(word.toLowerCase())) refuse();
  }
}
