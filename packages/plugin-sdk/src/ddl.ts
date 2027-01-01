/**
 * The DDL a table definition becomes, per dialect.
 *
 * Lives in the SDK because two things need the identical mapping: the CLI,
 * which writes a plugin's migration files, and the server, which applies them.
 * A second copy would drift and produce a migration the runner could not
 * reproduce.
 *
 * The mapping itself is the one scripts/generate-dialect-schema.cjs applies to
 * core's schema, kept deliberately in step with it.
 */

import { KEY_LENGTH, prefixedTableName, tablePrefix } from "./db.js";
import type {
  PluginColumn,
  PluginTableDefinition,
  PluginTableIndex,
} from "./db.js";

/** Which engine the DDL is for. Matches core's DatabaseDialect exactly. */
export type SqlDialect = "sqlite" | "postgres" | "mysql";

/** The core tables a plugin may point a foreign key at, and nothing else. */
export const REFERENCEABLE = {
  refUser: { table: "users", column: "id" },
  refHost: { table: "ssh_data", column: "id" },
} as const;

function camelToSnake(value: string): string {
  return value.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

/** The SQL column name for a declared property. */
export function columnName(property: string, column?: PluginColumn): string {
  void column;
  return camelToSnake(property);
}

function quote(dialect: SqlDialect, identifier: string): string {
  if (dialect === "mysql") return "`" + identifier + "`";
  return '"' + identifier + '"';
}

/**
 * The physical type for a column on one dialect.
 *
 * Mirrors generate-dialect-schema.cjs: an autoincrement key is serial /
 * auto_increment, a boolean is native off sqlite, and anything carrying a key
 * has to be varchar because MySQL will not index TEXT.
 */
function columnType(
  dialect: SqlDialect,
  column: PluginColumn,
  keyed: boolean,
): string {
  switch (column.type) {
    case "id":
      if (dialect === "postgres") return "serial";
      if (dialect === "mysql") return "int AUTO_INCREMENT";
      return "integer";
    case "integer":
      return dialect === "mysql" ? "int" : "integer";
    case "bigint":
      return dialect === "sqlite" ? "integer" : "bigint";
    case "real":
      if (dialect === "sqlite") return "real";
      return dialect === "mysql" ? "double" : "double precision";
    case "boolean":
      return dialect === "sqlite" ? "integer" : "boolean";
    case "varchar":
      return dialect === "sqlite"
        ? "text"
        : `varchar(${column.length ?? KEY_LENGTH})`;
    case "refUser":
      return dialect === "sqlite" ? "text" : `varchar(${KEY_LENGTH})`;
    case "refHost":
      return dialect === "mysql" ? "int" : "integer";
    default:
      // A keyed string has to be indexable, so it narrows to varchar even
      // though it was declared unbounded. defineTable refuses to index a
      // text/json column, so in practice this only catches a primary key.
      if (keyed && dialect !== "sqlite") return `varchar(${KEY_LENGTH})`;
      // MySQL TEXT stops at 64KB, so free text, json and secrets go long.
      if (dialect === "mysql" && column.type !== "timestamp") return "longtext";
      return "text";
  }
}

/** Column types that are TEXT or LONGTEXT on MySQL when nothing keys them. */
const TEXT_ON_MYSQL: ReadonlySet<PluginColumn["type"]> = new Set([
  "text",
  "json",
  "encryptedText",
  "timestamp",
]);

function defaultClause(dialect: SqlDialect, column: PluginColumn): string {
  if (column.defaultNow) {
    // MySQL rejects a bare DEFAULT CURRENT_TIMESTAMP on a text column; an
    // expression default is written parenthesised. MariaDB takes either.
    return dialect === "mysql"
      ? " DEFAULT (CURRENT_TIMESTAMP)"
      : " DEFAULT CURRENT_TIMESTAMP";
  }
  if (column.defaultValue === undefined) return "";
  const value = column.defaultValue;
  if (value === null) return " DEFAULT NULL";
  if (typeof value === "boolean") {
    return dialect === "sqlite"
      ? ` DEFAULT ${value ? 1 : 0}`
      : ` DEFAULT ${value ? "true" : "false"}`;
  }
  if (typeof value === "number") return ` DEFAULT ${value}`;
  const literal = `'${String(value).replace(/'/g, "''")}'`;
  // MySQL refuses a literal default on a TEXT column but takes an expression.
  if (dialect === "mysql" && TEXT_ON_MYSQL.has(column.type)) {
    return ` DEFAULT (${literal})`;
  }
  return ` DEFAULT ${literal}`;
}

/** Every column that carries a key, and so must be indexable on MySQL. */
export function keyedColumns(
  definition: PluginTableDefinition,
): ReadonlySet<string> {
  const keyed = new Set<string>();
  for (const [property, column] of Object.entries(definition.columns)) {
    if (column.primaryKey || column.unique) keyed.add(property);
    if (column.type === "refUser" || column.type === "refHost") {
      keyed.add(property);
    }
  }
  for (const index of definition.indexes) {
    for (const property of index.columns) keyed.add(property);
  }
  return keyed;
}

function indexStatement(
  dialect: SqlDialect,
  physical: string,
  definition: PluginTableDefinition,
  entry: PluginTableIndex,
): string {
  const columns = entry.columns
    .map((property) =>
      quote(dialect, columnName(property, definition.columns[property])),
    )
    .join(", ");
  const unique = entry.unique ? "UNIQUE " : "";
  // MySQL has no CREATE INDEX IF NOT EXISTS. A plugin migration runs once,
  // recorded in plugin_migrations, so the guard is the ledger, not the DDL.
  const guard = dialect === "mysql" ? "" : "IF NOT EXISTS ";
  return `CREATE ${unique}INDEX ${guard}${quote(dialect, entry.name)} ON ${quote(dialect, physical)} (${columns});`;
}

function createStatements(
  dialect: SqlDialect,
  physical: string,
  definition: PluginTableDefinition,
): { table: string; indexes: string[] } {
  const keyed = keyedColumns(definition);

  const lines: string[] = [];
  const constraints: string[] = [];

  for (const [property, column] of Object.entries(definition.columns)) {
    const name = columnName(property, column);
    const type = columnType(dialect, column, keyed.has(property));

    let line = `  ${quote(dialect, name)} ${type}`;
    if (column.type === "id") {
      line += " PRIMARY KEY";
      if (dialect === "sqlite") line += " AUTOINCREMENT";
    } else {
      if (column.primaryKey) line += " PRIMARY KEY";
      if (column.notNull) line += " NOT NULL";
      if (column.unique) line += " UNIQUE";
      line += defaultClause(dialect, column);
    }
    lines.push(line);

    const reference =
      column.type === "refUser"
        ? REFERENCEABLE.refUser
        : column.type === "refHost"
          ? REFERENCEABLE.refHost
          : null;
    if (reference) {
      constraints.push(
        `  FOREIGN KEY (${quote(dialect, name)}) REFERENCES ${quote(dialect, reference.table)} (${quote(dialect, reference.column)}) ON DELETE CASCADE`,
      );
    }
  }

  const body = [...lines, ...constraints].join(",\n");
  return {
    table: `CREATE TABLE IF NOT EXISTS ${quote(dialect, physical)} (\n${body}\n);`,
    indexes: definition.indexes.map((entry) =>
      indexStatement(dialect, physical, definition, entry),
    ),
  };
}

/** The CREATE TABLE and CREATE INDEX statements for one definition. */
export function createTableSql(
  dialect: SqlDialect,
  pluginId: string,
  definition: PluginTableDefinition,
): string[] {
  const physical = prefixedTableName(pluginId, definition.name);
  const { table, indexes } = createStatements(dialect, physical, definition);
  return [table, ...indexes];
}

/**
 * Takes over a legacy core table by renaming it into the plugin's namespace.
 *
 * A plain SQL migration cannot ask whether the legacy table exists, so it
 * creates it first when it does not (a fresh install) and then renames either
 * way. Both paths end with the same table and the same rows.
 *
 * Indexes are created on the legacy name with IF NOT EXISTS before the rename,
 * which is why an adopted definition keeps the legacy index names: an index
 * that already exists is left alone and follows the table. MySQL has no
 * CREATE INDEX IF NOT EXISTS, so there none are emitted. That is safe because
 * every legacy table reached MySQL through core's drizzle migrations, which
 * already created its indexes.
 */
export function adoptTableSql(
  dialect: SqlDialect,
  pluginId: string,
  definition: PluginTableDefinition,
): string[] {
  const legacy = definition.adopts;
  if (!legacy) {
    throw new Error(`Table "${definition.name}" does not adopt a legacy table`);
  }
  const physical = prefixedTableName(pluginId, definition.name);
  const { table, indexes } = createStatements(dialect, legacy, definition);

  const rename =
    dialect === "mysql"
      ? `RENAME TABLE ${quote(dialect, legacy)} TO ${quote(dialect, physical)};`
      : `ALTER TABLE ${quote(dialect, legacy)} RENAME TO ${quote(dialect, physical)};`;

  return [table, ...(dialect === "mysql" ? [] : indexes), rename];
}

/**
 * Splits a migration file into statements.
 *
 * Deliberately simple: statements end at a semicolon that is not inside a
 * string literal or a comment. A plugin needing more than that should put the
 * logic in its own code, not in DDL.
 */
export function splitStatements(source: string): string[] {
  const statements: string[] = [];
  let current = "";
  let quoteChar: string | null = null;
  let lineComment = false;
  let blockComment = false;
  // False for a chunk that is only comments, which a driver refuses to run.
  let hasSql = false;

  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    const next = source[i + 1];

    if (lineComment) {
      current += char;
      if (char === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      current += char;
      if (char === "*" && next === "/") {
        current += next;
        i++;
        blockComment = false;
      }
      continue;
    }
    if (quoteChar) {
      current += char;
      // '' inside a quoted string is an escaped quote, not a terminator.
      if (char === quoteChar) {
        if (next === quoteChar) {
          current += next;
          i++;
        } else {
          quoteChar = null;
        }
      }
      continue;
    }

    if (char === "-" && next === "-") {
      lineComment = true;
      current += char;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      current += char;
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quoteChar = char;
      hasSql = true;
      current += char;
      continue;
    }
    if (char === ";") {
      if (hasSql) statements.push(current.trim());
      current = "";
      hasSql = false;
      continue;
    }
    if (char.trim() !== "") hasSql = true;
    current += char;
  }

  if (hasSql) statements.push(current.trim());
  return statements;
}

/** DROP statement for a definition, for removePluginData. */
export function dropTableSql(
  dialect: SqlDialect,
  pluginId: string,
  definition: PluginTableDefinition,
): string {
  const physical = prefixedTableName(pluginId, definition.name);
  return `DROP TABLE IF EXISTS ${quote(dialect, physical)};`;
}

/** The ALTER that adds one newly declared column. */
export function addColumnSql(
  dialect: SqlDialect,
  pluginId: string,
  definition: PluginTableDefinition,
  property: string,
): string {
  const physical = prefixedTableName(pluginId, definition.name);
  const column = definition.columns[property];
  const keyed = keyedColumns(definition).has(property);
  const name = columnName(property, column);

  let line = `${quote(dialect, name)} ${columnType(dialect, column, keyed)}`;
  if (column.notNull) line += " NOT NULL";
  line += defaultClause(dialect, column);

  return `ALTER TABLE ${quote(dialect, physical)} ADD COLUMN ${line};`;
}

interface SqlToken {
  /** As written: a bare word keeps its case, a quoted name loses its quotes. */
  value: string;
  kind: "word" | "quoted" | "punct";
  /** What a string literal holds. Its value is only the quote mark. */
  text?: string;
}

/** Where the quote ending a string or name is. A doubled one is a character, except in brackets. */
function closingQuote(source: string, from: number, close: string): number {
  let i = from;
  while (i < source.length) {
    if (source[i] !== close) i++;
    else if (close !== "]" && source[i + 1] === close) i += 2;
    else break;
  }
  return i;
}

/**
 * Words and identifiers in one statement, with comments and string literals
 * dropped. `"x"`, `` `x` `` and `[x]` all come out as the identifier x, so no
 * quoting style hides a table name from the ownership check.
 */
function tokenize(source: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    const next = source[i + 1];
    if (/\s/.test(char)) {
      i++;
    } else if (char === "-" && next === "-") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (char === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end < 0 ? source.length : end + 2;
    } else if (char === "'") {
      const end = closingQuote(source, i + 1, "'");
      tokens.push({
        value: "'",
        kind: "punct",
        text: source.slice(i + 1, end),
      });
      i = end + 1;
    } else if (char === '"' || char === "`" || char === "[") {
      const close = char === "[" ? "]" : char;
      const end = closingQuote(source, i + 1, close);
      const name = source.slice(i + 1, end);
      tokens.push({
        value: close === "]" ? name : name.replaceAll(close + close, close),
        kind: "quoted",
      });
      i = end + 1;
    } else if (/[A-Za-z0-9_$]/.test(char)) {
      let value = "";
      while (i < source.length && /[A-Za-z0-9_$]/.test(source[i])) {
        value += source[i++];
      }
      tokens.push({ value, kind: "word" });
    } else {
      tokens.push({ value: char, kind: "punct" });
      i++;
    }
  }
  return tokens;
}

/** Statements a plugin migration may never contain. */
const REFUSED_STATEMENTS = new Set([
  "ATTACH",
  "DETACH",
  "PRAGMA",
  "GRANT",
  "REVOKE",
  "COPY",
  "LOAD",
  "DO",
  "CALL",
  "HANDLER",
  "WITH",
  "SET",
  "VACUUM",
]);

/** What a migration may CREATE, ALTER or DROP. Anything else is refused. */
const TABLE_OBJECTS = new Set(["TABLE", "VIEW"]);
/** Allowed, but only under the plugin's own prefix. */
const PREFIXED_OBJECTS = new Set(["SEQUENCE", "TYPE"]);

/**
 * Functions that read or write files, read or change server settings, hold the
 * database up or run a string as SQL. A SELECT calling one of them could do
 * anything, so it is refused.
 */
const REFUSED_FUNCTIONS = new Set([
  "SET_CONFIG",
  "PG_READ_FILE",
  "PG_READ_BINARY_FILE",
  "PG_LS_DIR",
  "PG_STAT_FILE",
  "PG_FILE_WRITE",
  "LO_IMPORT",
  "LO_EXPORT",
  "LO_FROM_BYTEA",
  "DBLINK",
  "DBLINK_EXEC",
  "QUERY_TO_XML",
  "QUERY_TO_XML_AND_XMLSCHEMA",
  "CURSOR_TO_XML",
  "TABLE_TO_XML",
  "TABLE_TO_XML_AND_XMLSCHEMA",
  "SCHEMA_TO_XML",
  "SCHEMA_TO_XML_AND_XMLSCHEMA",
  "DATABASE_TO_XML",
  "DATABASE_TO_XML_AND_XMLSCHEMA",
  "TS_STAT",
  "TS_REWRITE",
  "CROSSTAB",
  "CONNECTBY",
  "CURRENT_SETTING",
  "PG_SLEEP",
  "PG_SLEEP_FOR",
  "PG_SLEEP_UNTIL",
  "SLEEP",
  "BENCHMARK",
  "GET_LOCK",
  "LO_CREAT",
  "LO_CREATE",
  "LO_OPEN",
  "LO_GET",
  "LO_PUT",
  "LO_UNLINK",
  "LOREAD",
  "LOWRITE",
  "PG_TERMINATE_BACKEND",
  "PG_CANCEL_BACKEND",
  "PG_RELOAD_CONF",
  "LOAD_FILE",
  "LOAD_EXTENSION",
  "SYS_EXEC",
  "SYS_EVAL",
]);

const CREATE_MODIFIERS = [
  "OR",
  "REPLACE",
  "TEMP",
  "TEMPORARY",
  "UNLOGGED",
  "GLOBAL",
  "LOCAL",
  "VIRTUAL",
  "UNIQUE",
  "CONCURRENTLY",
];

/** One statement as its tokens, with the lookups every check needs. */
class Statement {
  readonly tokens: SqlToken[];

  constructor(sql: string) {
    this.tokens = tokenize(sql);
  }

  /** The bare word at `at` in capitals, empty for anything else. */
  upper(at: number): string {
    const token = this.tokens[at];
    return token?.kind === "word" ? token.value.toUpperCase() : "";
  }

  value(at: number): string | undefined {
    return this.tokens[at]?.value;
  }

  /** The index after any of these words. */
  skip(at: number, words: string[]): number {
    while (words.includes(this.upper(at))) at++;
    return at;
  }

  /** Where the word is next, or -1. */
  find(word: string, from = 0): number {
    for (let at = from; at < this.tokens.length; at++) {
      if (this.upper(at) === word) return at;
    }
    return -1;
  }
}

/** Checks one migration's statements and collects what is wrong with them. */
class MigrationCheck {
  readonly problems: string[] = [];

  constructor(
    private readonly prefix: string,
    private readonly ownedLegacy: ReadonlySet<string>,
    private readonly indexes: ReadonlySet<string>,
  ) {}

  /** Checks the table name at `at`, returns the index after it. */
  private table(statement: Statement, at: number): number {
    const name = statement.tokens[at];
    if (!name || name.kind === "punct") {
      this.problems.push("a statement writes to a table with no name");
      return at + 1;
    }
    if (statement.value(at + 1) === ".") {
      this.problems.push(
        `"${name.value}.${statement.value(at + 2) ?? ""}" names a schema; a plugin may only write its own tables`,
      );
      return at + 3;
    }
    if (
      !name.value.startsWith(this.prefix) &&
      !this.ownedLegacy.has(name.value)
    ) {
      this.problems.push(
        `writes to "${name.value}", which is not prefixed "${this.prefix}"`,
      );
    }
    return at + 1;
  }

  /** A table and any more after commas: DROP TABLE a, b drops both. */
  private tables(statement: Statement, at: number): number {
    at = this.table(statement, at);
    while (statement.value(at) === ",") at = this.table(statement, at + 1);
    return at;
  }

  /**
   * Refused functions are refused in every statement, DDL defaults and index
   * expressions included, since those run them too.
   */
  private functions(statement: Statement): void {
    statement.tokens.forEach((token, at) => {
      if (token.kind === "punct" || statement.value(at + 1) !== "(") return;
      const name = token.value.toUpperCase();
      if (REFUSED_FUNCTIONS.has(name)) {
        this.problems.push(
          `${token.value}() is not allowed in a plugin migration`,
        );
      }
      // setval can break a core table's ids, so only the plugin's own.
      if (
        name === "SETVAL" &&
        !setvalTarget(statement, at + 2)?.startsWith(this.prefix)
      ) {
        this.problems.push(
          "setval() may only target this plugin's own sequences",
        );
      }
    });
  }

  statement(statement: Statement): void {
    if (statement.tokens.length === 0) return;
    this.functions(statement);
    const first = statement.upper(0);
    if (REFUSED_STATEMENTS.has(first)) {
      this.problems.push(`${first} is not allowed in a plugin migration`);
    } else if (first !== "CREATE" && statement.find("CASCADE") > 0) {
      this.problems.push("CASCADE is not allowed in a plugin migration");
    } else if (Object.hasOwn(this.checks, first)) {
      this.checks[first](statement, first);
    } else {
      this.problems.push(
        `"${statement.value(0)}" statements are not allowed in a plugin migration`,
      );
    }
  }

  /** What each allowed statement writes to, by its first word. */
  private readonly checks: Record<
    string,
    (statement: Statement, first: string) => void
  > = {
    CREATE: (statement, first) => this.object(statement, first),
    ALTER: (statement, first) => this.object(statement, first),
    DROP: (statement, first) => this.object(statement, first),
    RENAME: (statement) => this.rename(statement),
    TRUNCATE: (statement) => {
      this.tables(statement, statement.skip(1, ["TABLE", "ONLY"]));
    },
    INSERT: (statement, first) => this.insert(statement, first),
    REPLACE: (statement, first) => this.insert(statement, first),
    UPDATE: (statement) => this.update(statement),
    DELETE: (statement) => this.delete(statement),
    SELECT: (statement) => {
      // SELECT ... INTO creates a table on Postgres and writes a file on MySQL.
      if (statement.find("INTO") > 0) {
        this.problems.push("SELECT INTO is not allowed in a plugin migration");
      }
    },
    COMMENT: () => {},
  };

  /** CREATE, ALTER and DROP. */
  private object(statement: Statement, first: string): void {
    let at = statement.skip(1, CREATE_MODIFIERS);
    const object = statement.upper(at);
    if (object === "INDEX") {
      this.index(statement, first, at);
      return;
    }
    if (PREFIXED_OBJECTS.has(object)) {
      const name = statement.value(
        statement.skip(at + 1, ["IF", "NOT", "EXISTS"]),
      );
      if (!name?.startsWith(this.prefix)) {
        this.problems.push(
          `${first} ${object} "${name ?? ""}" is not prefixed "${this.prefix}"`,
        );
      }
      return;
    }
    if (!TABLE_OBJECTS.has(object)) {
      this.problems.push(
        `${first} ${object || statement.value(at) || ""} is not allowed in a plugin migration`,
      );
      return;
    }
    at = statement.skip(at + 1, ["IF", "NOT", "EXISTS", "ONLY"]);
    at =
      first === "DROP" ? this.tables(statement, at) : this.table(statement, at);
    // ALTER TABLE p_x RENAME TO users moves a table out of the namespace.
    // RENAME [COLUMN] a TO b renames a column and is fine.
    for (let rename = statement.find("RENAME", at); rename > 0;) {
      const next = statement.upper(rename + 1);
      if (next === "TO" || next === "AS") this.table(statement, rename + 2);
      rename = statement.find("RENAME", rename + 1);
    }
  }

  /** The index name is free; the table after ON is what it writes to. */
  private index(statement: Statement, first: string, at: number): void {
    const on = statement.find("ON", at);
    if (on > 0) {
      this.table(statement, statement.skip(on + 1, ["ONLY"]));
      return;
    }
    if (first === "CREATE") {
      this.problems.push("CREATE INDEX without ON is not allowed");
      return;
    }
    // DROP INDEX name: only an index this plugin created.
    const nameAt = statement.skip(at + 1, ["IF", "EXISTS", "CONCURRENTLY"]);
    const name = statement.tokens[nameAt];
    if (
      !name ||
      name.kind === "punct" ||
      statement.value(nameAt + 1) === "." ||
      (!name.value.startsWith(this.prefix) && !this.indexes.has(name.value))
    ) {
      this.problems.push(
        `${first} INDEX "${name?.value ?? ""}" is not an index this plugin created`,
      );
    }
  }

  /** RENAME TABLE a TO b, c TO d */
  private rename(statement: Statement): void {
    let at = statement.skip(1, ["TABLE"]);
    while (at < statement.tokens.length) {
      at = this.table(statement, at);
      if (statement.upper(at) !== "TO") break;
      at = this.table(statement, at + 1);
      if (statement.value(at) !== ",") break;
      at++;
    }
  }

  private insert(statement: Statement, first: string): void {
    const into = statement.find("INTO");
    if (into > 0) this.table(statement, into + 1);
    else this.problems.push(`${first} without INTO is not allowed`);
  }

  private update(statement: Statement): void {
    // MySQL writes every table before SET: UPDATE a JOIN b ... SET b.x = 1.
    const set = statement.find("SET");
    const end = set > 0 ? set : statement.tokens.length;
    for (let at = 1; at < end; at++) {
      if (statement.upper(at) === "JOIN" || statement.value(at) === ",") {
        this.table(statement, at + 1);
      }
    }
    this.table(statement, statement.skip(1, UPDATE_MODIFIERS));
  }

  private delete(statement: Statement): void {
    const from = statement.find("FROM");
    if (from < 0) {
      this.problems.push("DELETE without FROM is not allowed");
      return;
    }
    // MySQL: DELETE a, b FROM ... deletes from a and b.
    let at = statement.skip(1, ["LOW_PRIORITY", "QUICK", "IGNORE"]);
    if (at >= from) {
      // DELETE FROM a, b USING ... deletes from both.
      this.tables(statement, statement.skip(from + 1, ["ONLY"]));
      return;
    }
    while (at < from) {
      at = this.table(statement, at);
      if (statement.value(at) !== ",") break;
      at++;
    }
  }
}

const UPDATE_MODIFIERS = [
  "OR",
  "ROLLBACK",
  "ABORT",
  "REPLACE",
  "FAIL",
  "IGNORE",
  "ONLY",
  "LOW_PRIORITY",
];

/**
 * The sequence or table a setval names. Only a whole plain string, cast to
 * regclass or not, or a plain pg_get_serial_sequence call can be checked.
 */
function setvalTarget(statement: Statement, at: number): string | undefined {
  const { tokens } = statement;
  if (statement.upper(at) === "PG_GET_SERIAL_SEQUENCE") {
    const plain =
      statement.value(at + 1) === "(" &&
      statement.value(at + 3) === "," &&
      tokens[at + 4]?.text !== undefined &&
      statement.value(at + 5) === ")" &&
      statement.value(at + 6) === ",";
    return plain ? tokens[at + 2]?.text : undefined;
  }
  const cast =
    statement.value(at + 1) === ":" &&
    statement.value(at + 2) === ":" &&
    statement.upper(at + 3) === "REGCLASS";
  return statement.value(at + (cast ? 4 : 1)) === ","
    ? tokens[at]?.text
    : undefined;
}

/**
 * Writing that lets a string end somewhere else for the engine than for this
 * check. The splitter and tokenizer follow standard quoting only, so MySQL
 * backslash escapes, E'' strings and Postgres dollar quoting are not allowed.
 */
function quotingProblems(sql: string): string[] {
  const problems: string[] = [];
  if (sql.includes("\\")) {
    problems.push("backslashes are not allowed in a plugin migration");
  }
  if (/\$[A-Za-z_0-9]*\$/.test(sql)) {
    problems.push(
      "dollar-quoted strings are not allowed in a plugin migration",
    );
  }
  // Postgres lets U&"" names and strings pick their own escape character, so
  // what is written is not the name the engine reads.
  if (/\bU&["']/i.test(sql)) {
    problems.push("U& names and strings are not allowed in a plugin migration");
  }
  return problems;
}

/**
 * Every problem with the tables a migration writes to.
 *
 * The check has to hold against a plugin that is trying, not only one that
 * made a typo, so it reads each statement the way the engine does rather
 * than matching one pattern: a comment between a keyword and a name, bracket
 * quoting, a second name in a DROP list, a schema-qualified name and
 * `ALTER ... RENAME TO users` are all seen. Reads (FROM, JOIN, REFERENCES)
 * are allowed; writes outside the plugin's prefix are not.
 *
 * `ownedLegacy` lists the legacy core tables this plugin adopts.
 */
export function findUnownedTableWrites(
  pluginId: string,
  sql: string,
  ownedLegacy: ReadonlySet<string> = new Set(),
  ownedIndexes: ReadonlySet<string> = new Set(),
): string[] {
  const quoting = quotingProblems(sql);
  if (quoting.length > 0) return quoting;
  const check = new MigrationCheck(
    tablePrefix(pluginId),
    ownedLegacy,
    new Set([
      ...ownedIndexes,
      ...collectOwnedIndexes(pluginId, [sql], ownedLegacy),
    ]),
  );
  for (const statement of splitStatements(sql)) {
    check.statement(new Statement(statement));
  }
  return check.problems;
}

/**
 * Names of the indexes a plugin's migrations create on its own tables, so a
 * later DROP INDEX with no ON clause can be checked against them.
 */
export function collectOwnedIndexes(
  pluginId: string,
  sqls: readonly string[],
  ownedLegacy: ReadonlySet<string> = new Set(),
): Set<string> {
  const prefix = tablePrefix(pluginId);
  const owned = new Set<string>();
  for (const sql of sqls) {
    for (const source of splitStatements(sql)) {
      const statement = new Statement(source);
      const { tokens } = statement;
      if (statement.upper(0) !== "CREATE") continue;
      let at = statement.skip(1, CREATE_MODIFIERS);
      if (statement.upper(at) !== "INDEX") continue;
      at = statement.skip(at + 1, ["IF", "NOT", "EXISTS"]);
      const name = tokens[at];
      const found = statement.find("ON", at);
      if (found < 0) continue;
      const on = statement.upper(found + 1) === "ONLY" ? found + 1 : found;
      const target = tokens[on + 1];
      if (
        name &&
        name.kind !== "punct" &&
        target &&
        tokens[on + 2]?.value !== "." &&
        (target.value.startsWith(prefix) || ownedLegacy.has(target.value))
      ) {
        owned.add(name.value);
      }
    }
  }
  return owned;
}
