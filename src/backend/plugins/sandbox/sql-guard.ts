/**
 * The check core runs on every SQL statement a sandboxed plugin sends through
 * its proxy Drizzle client. The plugin builds queries with Drizzle in its own
 * process; only the SQL text and the bound values reach core.
 *
 * sql-reader.ts splits the statement the way its database does, then this:
 *   - allows one statement only;
 *   - refuses anything that reaches outside a table or changes the schema
 *     (ATTACH, PRAGMA, DDL, transactions, file and catalog functions);
 *   - walks every table list in full (sql-tables.ts) and requires each name in
 *     it to be one of the plugin's own tables, a ref it was granted, or a CTE
 *     in scope;
 *   - keeps refs and CTEs read only: a write target must be the plugin's own
 *     table.
 *
 * Migrations run in core from the plugin's migration files, never through
 * here, so DDL is never needed at runtime.
 */
import {
  isPunct,
  nameOf,
  readSql,
  type SqlDialect,
  type Token,
  wordOf,
} from "./sql-reader.js";
import { checkTables, type SqlTables } from "./sql-tables.js";

export type { SqlDialect };

interface SqlGuardResult {
  ok: boolean;
  reason?: string;
  tables: string[];
}

interface SqlGuardTables {
  /** The plugin's own tables: read and write. Lower case. */
  own: SqlTables;
  /** Core tables from db.refs(): read only. Lower case. */
  readOnly?: SqlTables;
  /** Allows setval, for a migration whose sequence was checked already. */
  sequences?: boolean;
}

/** Words that never appear in a statement a plugin may run. */
const FORBIDDEN_WORDS = new Set([
  "attach",
  "detach",
  "pragma",
  "vacuum",
  "create",
  "drop",
  "alter",
  "truncate",
  "rename",
  "reindex",
  "analyze",
  "savepoint",
  "release",
  "begin",
  "commit",
  "rollback",
  "start",
  "grant",
  "revoke",
  "copy",
  "load",
  "outfile",
  "dumpfile",
  "infile",
  "handler",
  "lock",
  "unlock",
  "call",
  "do",
  "execute",
  "prepare",
  "deallocate",
  "listen",
  "notify",
  "set",
  "show",
  "use",
  "flush",
  "kill",
  "shutdown",
  "install",
  "uninstall",
  "cluster",
  "checkpoint",
  "discard",
  "reset",
  "security",
  "comment",
  "import",
  "merge",
]);

/** Functions that read files, run code or leave the database. */
const FORBIDDEN_FUNCTIONS = new Set([
  "load_extension",
  "readfile",
  "writefile",
  "edit",
  "fts3_tokenizer",
  "sqlite_compileoption_get",
  "load_file",
  "sys_exec",
  "sys_eval",
  "pg_read_file",
  "pg_read_binary_file",
  "pg_ls_dir",
  "pg_stat_file",
  "lo_import",
  "lo_export",
  "lo_get",
  "lo_put",
  "dblink",
  "dblink_exec",
  "pg_sleep",
  "sleep",
  "benchmark",
  "set_config",
  "current_setting",
  "pg_terminate_backend",
  "pg_cancel_backend",
  "pg_reload_conf",
  "ts_stat",
  "ts_rewrite",
  "crosstab",
  "connectby",
  "get_lock",
  // Counts up or resets the ids of any table.
  "nextval",
  "setval",
]);

/** The only pg_ functions a query may call. The rest reach the server. */
const ALLOWED_PG_FUNCTIONS = new Set([
  "pg_typeof",
  "pg_column_size",
  "pg_advisory_xact_lock",
  "pg_try_advisory_xact_lock",
]);

function forbiddenFunction(name: string): boolean {
  return (
    FORBIDDEN_FUNCTIONS.has(name) ||
    name.startsWith("sqlite3mc_") ||
    name.startsWith("pragma_") ||
    (name.startsWith("pg_") && !ALLOWED_PG_FUNCTIONS.has(name)) ||
    name.startsWith("lo_") ||
    name.startsWith("dblink") ||
    // query_to_xml and its relatives run SQL given as text.
    name.includes("_to_xml")
  );
}

const SEQUENCE_FUNCTIONS = new Set(["setval", "pg_get_serial_sequence"]);

/** Statement kinds a plugin may run at all. */
const ALLOWED_LEADS = new Set([
  "select",
  "insert",
  "update",
  "delete",
  "replace",
  "with",
  "values",
]);

function refuse(reason: string): SqlGuardResult {
  return { ok: false, reason, tables: [] };
}

/** Catalog reads are refused wherever they appear, not only after FROM. */
function isCatalog(word: string): boolean {
  return (
    word.startsWith("sqlite_") ||
    word === "information_schema" ||
    word === "pg_catalog" ||
    word === "performance_schema"
  );
}

/** Why the token at `index` can't be in a plugin's statement, or null. */
function refusedToken(
  tokens: Token[],
  index: number,
  sequences: boolean,
): string | null {
  // A quoted function name is still a call.
  const name = nameOf(tokens[index]);
  if (name === null) return null;
  if (
    isPunct(tokens[index + 1], "(") &&
    forbiddenFunction(name) &&
    !(sequences && SEQUENCE_FUNCTIONS.has(name))
  ) {
    return `${name} is not allowed`;
  }
  const word = wordOf(tokens[index]);
  if (word === null) return null;
  if (FORBIDDEN_WORDS.has(word) && !isUpsertOrSet(tokens, index, word)) {
    return `${word} is not allowed`;
  }
  return isCatalog(word) ? `${word} is part of the database catalog` : null;
}

/** "do update set", "on conflict do nothing" and "update ... set" are fine. */
function isUpsertOrSet(tokens: Token[], index: number, word: string): boolean {
  if (word === "set") return isSetClause(tokens, index);
  if (word !== "do") return false;
  const next = wordOf(tokens[index + 1]);
  return (
    (next === "update" || next === "nothing") &&
    tokens.slice(0, index).some((token) => wordOf(token) === "conflict")
  );
}

/** "set" as in UPDATE t SET or ON CONFLICT DO UPDATE SET, nothing else. */
function isSetClause(tokens: Token[], index: number): boolean {
  for (let j = index - 1; j >= 0; j--) {
    const word = wordOf(tokens[j]);
    if (word === "update") return true;
    if (word === "select" || word === "where" || word === "from") return false;
  }
  return false;
}

export function checkPluginSql(
  sql: string,
  tables: SqlGuardTables,
  dialect: SqlDialect = "sqlite",
): SqlGuardResult {
  let tokens: Token[];
  try {
    tokens = readSql(sql, dialect);
  } catch (error) {
    return refuse((error as Error).message);
  }

  // One statement. A trailing semicolon is fine; anything after it is not.
  const semi = tokens.findIndex((token) => isPunct(token, ";"));
  if (semi >= 0) {
    if (semi !== tokens.length - 1) return refuse("more than one statement");
    tokens = tokens.slice(0, semi);
  }
  if (tokens.length === 0) return refuse("empty statement");

  const lead = wordOf(tokens[0]);
  if (!lead || !ALLOWED_LEADS.has(lead)) {
    return refuse(`${lead ?? "that statement"} is not allowed`);
  }
  for (let index = 0; index < tokens.length; index++) {
    const reason = refusedToken(tokens, index, tables.sequences ?? false);
    if (reason) return refuse(reason);
  }
  return checkTables(tokens, {
    own: tables.own,
    readOnly: tables.readOnly ?? new Set<string>(),
    dialect,
    forbiddenFunction,
  });
}

/** Words that tie a table to rows of another one, outside any parentheses. */
const LINK_WORDS = new Set([
  "inherit",
  "inherits",
  "attach",
  "exchange",
  "union",
  "of",
]);

/** One statement without its comments, with every name quoted one way. */
function plainSql(tokens: Token[]): string {
  return tokens
    .map((token) => {
      if (token.kind === "name") return `"${token.value.replace(/"/g, '""')}"`;
      if (token.kind === "string") return `'${token.text ?? ""}'`;
      if (token.kind === "number") return "0";
      return token.kind === "param" ? "?" : token.value;
    })
    .join(" ");
}

/**
 * What a plugin migration reads. It may fill its tables from its own tables
 * only, and may not create anything that keeps showing rows of another one.
 * `lasting` checks just the second, for migrations that already ran. `plain`
 * is the statement as the database reads it, for the check on what it writes.
 */
export function checkPluginMigration(
  sql: string,
  own: SqlTables,
  dialect: SqlDialect,
  lasting = false,
): SqlGuardResult & { plain: string } {
  let tokens: Token[];
  try {
    tokens = readSql(sql, dialect);
  } catch (error) {
    return { ...refuse((error as Error).message), plain: "" };
  }
  const verdict = checkMigration(sql, tokens, own, dialect, lasting);
  return { ...verdict, plain: plainSql(tokens) };
}

function checkMigration(
  sql: string,
  tokens: Token[],
  own: SqlTables,
  dialect: SqlDialect,
  lasting: boolean,
): SqlGuardResult {
  const lead = wordOf(tokens[0]);
  if (lead && ALLOWED_LEADS.has(lead)) {
    return lasting
      ? { ok: true, tables: [] }
      : checkPluginSql(sql, { own, sequences: true }, dialect);
  }

  const links = lead === "create" || lead === "alter";
  let depth = 0;
  let objects = 0;
  for (const token of tokens) {
    if (isPunct(token, ";")) return refuse("only one statement is allowed");
    if (!links) continue;
    if (isPunct(token, "(")) depth++;
    if (isPunct(token, ")")) depth--;
    const word = wordOf(token);
    if (!word) continue;
    if (word === "table") objects++;
    if (
      word === "select" ||
      objects > 1 ||
      (lead === "create" && (word === "view" || word === "virtual")) ||
      (depth === 0 && LINK_WORDS.has(word))
    ) {
      return refuse(`${lead} with ${word} is not allowed`);
    }
  }
  return { ok: true, tables: [] };
}
