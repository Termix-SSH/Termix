/**
 * The check core runs on every SQL statement a sandboxed plugin sends through
 * its proxy Drizzle client. The plugin builds queries with Drizzle in its own
 * process; only the SQL text and the bound values reach core.
 *
 * It tokenizes the statement for the dialect (strings, comments, quoted names
 * and dollar quotes are understood, so none of them can hide a keyword or a
 * second statement), then:
 *   - allows one statement only;
 *   - refuses anything that reaches outside a table or changes the schema
 *     (ATTACH, PRAGMA, DDL, transactions, file and catalog functions);
 *   - walks every table list in full (commas, parentheses, joins, USING) and
 *     requires each name in it to be one of the plugin's own tables, a ref it
 *     was granted, or a CTE in scope;
 *   - keeps refs and CTEs read only: a write target must be the plugin's own
 *     table.
 *
 * Migrations run in core from the plugin's migration files, never through
 * here, so DDL is never needed at runtime.
 */

export type SqlDialect = "sqlite" | "postgres" | "mysql";

interface SqlGuardResult {
  ok: boolean;
  reason?: string;
  tables: string[];
}

type TableNames = Pick<ReadonlySet<string>, "has">;

interface SqlGuardTables {
  /** The plugin's own tables: read and write. Lower case. */
  own: TableNames;
  /** Core tables from db.refs(): read only. Lower case. */
  readOnly?: ReadonlySet<string>;
  /** Allows setval, for a migration whose sequence was checked already. */
  sequences?: boolean;
}

type Token =
  | { kind: "word"; value: string }
  | { kind: "name"; value: string }
  | { kind: "string"; escaped?: boolean; text?: string }
  | { kind: "param" }
  | { kind: "number" }
  | { kind: "punct"; value: string };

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

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_\u0080-￿]/.test(ch);
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_$\u0080-￿]/.test(ch);
}

/** The characters that turn -- into a comment for MySQL. */
function isMysqlBlank(code: number): boolean {
  return code <= 32 || code === 127;
}

class SqlTokenError extends Error {}

function tokenize(sql: string, dialect: SqlDialect): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = sql.length;
  if (sql.includes("\0")) throw new SqlTokenError("bad character");
  while (i < n) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    // -- comment. MySQL only sees one when a space or control character
    // follows, and Postgres also ends it at a carriage return.
    if (
      ch === "-" &&
      next === "-" &&
      (dialect !== "mysql" || i + 2 >= n || isMysqlBlank(sql.charCodeAt(i + 2)))
    ) {
      while (
        i < n &&
        sql[i] !== "\n" &&
        !(dialect === "postgres" && sql[i] === "\r")
      )
        i++;
      continue;
    }
    if (ch === "#" && dialect === "mysql") {
      while (i < n && sql[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      // MySQL runs the body of /*! ... */ as code and MariaDB that of
      // /*M! ... */, so refuse them outright.
      if (
        dialect === "mysql" &&
        /^(?:[!+]|M!)/i.test(sql.slice(i + 2, i + 4))
      ) {
        throw new SqlTokenError("executable comments are not allowed");
      }
      // Postgres nests block comments.
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (dialect === "postgres" && sql[i] === "/" && sql[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (sql[i] === "*" && sql[i + 1] === "/") {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      if (depth > 0) throw new SqlTokenError("unterminated comment");
      continue;
    }
    // Postgres names and strings with \\ escapes for characters, which could
    // spell a name this check never sees.
    if (
      dialect === "postgres" &&
      /^U&['"]/i.test(sql.slice(i, i + 3)) &&
      !isIdentPart(sql[i - 1] ?? " ")
    ) {
      throw new SqlTokenError("unicode escapes are not allowed");
    }
    // String literals. An X'..' style prefix is a word followed by a string,
    // which is fine: the prefix is never a table name. In MySQL and in the
    // Postgres E'..' form a backslash escapes the quote.
    const escapeString =
      dialect === "postgres" && (ch === "E" || ch === "e") && next === "'";
    if (ch === "'" || escapeString) {
      // Postgres joins strings split over lines and keeps the first one's
      // rules, so the second would be read differently here.
      const last = tokens[tokens.length - 1];
      if (last?.kind === "string" && last.escaped) {
        throw new SqlTokenError("split strings are not allowed");
      }
      i += escapeString ? 2 : 1;
      const from = i;
      let closed = false;
      while (i < n) {
        if (sql[i] === "\\" && (dialect === "mysql" || escapeString)) {
          i += 2;
          continue;
        }
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          closed = true;
          i++;
          break;
        }
        i++;
      }
      if (!closed) throw new SqlTokenError("unterminated string");
      tokens.push({
        kind: "string",
        escaped: escapeString,
        text: sql.slice(from, i - 1),
      });
      continue;
    }
    // Postgres dollar quoting: $$...$$ or $tag$...$tag$.
    if (ch === "$" && dialect === "postgres" && !/[0-9]/.test(next ?? "")) {
      const match =
        /^\$([A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/.exec(
          sql.slice(i),
        );
      if (!match) throw new SqlTokenError("unexpected $");
      const tag = match[0];
      const end = sql.indexOf(tag, i + tag.length);
      if (end < 0) throw new SqlTokenError("unterminated dollar quote");
      i = end + tag.length;
      tokens.push({ kind: "string" });
      continue;
    }
    // Quoted names.
    if (ch === '"' && dialect !== "mysql") {
      let value = "";
      i++;
      let closed = false;
      while (i < n) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          value += '"';
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          closed = true;
          i++;
          break;
        }
        value += sql[i++];
      }
      if (!closed) throw new SqlTokenError("unterminated name");
      tokens.push({ kind: "name", value });
      continue;
    }
    if (ch === '"' && dialect === "mysql") {
      // ANSI_QUOTES may be off, so a double quoted run is a string there.
      i++;
      let closed = false;
      while (i < n) {
        if (sql[i] === "\\") {
          i += 2;
          continue;
        }
        if (sql[i] === '"' && sql[i + 1] === '"') {
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          closed = true;
          i++;
          break;
        }
        i++;
      }
      if (!closed) throw new SqlTokenError("unterminated string");
      tokens.push({ kind: "string" });
      continue;
    }
    if (ch === "`" && dialect !== "postgres") {
      let value = "";
      i++;
      let closed = false;
      while (i < n) {
        if (sql[i] === "`" && sql[i + 1] === "`") {
          value += "`";
          i += 2;
          continue;
        }
        if (sql[i] === "`") {
          closed = true;
          i++;
          break;
        }
        value += sql[i++];
      }
      if (!closed) throw new SqlTokenError("unterminated name");
      tokens.push({ kind: "name", value });
      continue;
    }
    if (ch === "[" && dialect === "sqlite") {
      const end = sql.indexOf("]", i + 1);
      if (end < 0) throw new SqlTokenError("unterminated name");
      tokens.push({ kind: "name", value: sql.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    // Bound parameters: ?, ?1, $1, :name, @name.
    if (ch === "?") {
      i++;
      while (i < n && /[0-9]/.test(sql[i])) i++;
      tokens.push({ kind: "param" });
      continue;
    }
    if (ch === "$" && /[0-9]/.test(next ?? "")) {
      i++;
      while (i < n && /[0-9]/.test(sql[i])) i++;
      tokens.push({ kind: "param" });
      continue;
    }
    // MySQL @var and @@system variables reach server state.
    if (ch === "@" && dialect === "mysql") {
      throw new SqlTokenError("variables are not allowed");
    }
    // Only SQLite has named parameters. Elsewhere : and @ are operators.
    if (/[:@$#]/.test(ch) && dialect === "sqlite") {
      if (ch === "#" || ch === "$" || !isIdentStart(next ?? "")) {
        throw new SqlTokenError(`unexpected ${ch}`);
      }
      i++;
      while (i < n && isIdentPart(sql[i])) i++;
      // SQLite takes $name(anything) and name::name as one parameter.
      if (sql[i] === "(" || sql[i] === ":") {
        throw new SqlTokenError("unexpected text after a parameter");
      }
      tokens.push({ kind: "param" });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(next ?? ""))) {
      const found =
        /^(?:0[xX][0-9a-fA-F]+|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)/.exec(
          sql.slice(i, i + 512),
        );
      i += found?.[0].length ?? 1;
      // 1.0from is a number and a keyword to some databases.
      if (isIdentPart(sql[i] ?? " ")) {
        throw new SqlTokenError("a number must end before a word");
      }
      tokens.push({ kind: "number" });
      continue;
    }
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < n && isIdentPart(sql[i])) i++;
      tokens.push({ kind: "word", value: sql.slice(start, i) });
      continue;
    }
    tokens.push({ kind: "punct", value: ch });
    i++;
  }
  return tokens;
}

function wordOf(token: Token | undefined): string | null {
  return token?.kind === "word" ? token.value.toLowerCase() : null;
}

function nameOf(token: Token | undefined): string | null {
  if (!token) return null;
  if (token.kind === "word") return token.value.toLowerCase();
  if (token.kind === "name") return token.value.toLowerCase();
  return null;
}

function refuse(reason: string, tables: string[] = []): SqlGuardResult {
  return { ok: false, reason, tables };
}

export function checkPluginSql(
  sql: string,
  tables: SqlGuardTables,
  dialect: SqlDialect = "sqlite",
): SqlGuardResult {
  const readOnly = tables.readOnly ?? new Set<string>();
  let tokens: Token[];
  try {
    tokens = tokenize(sql, dialect);
  } catch (error) {
    return refuse((error as Error).message);
  }

  // One statement. A trailing semicolon is fine; anything after it is not.
  const semi = tokens.findIndex((t) => t.kind === "punct" && t.value === ";");
  if (semi >= 0) {
    if (semi !== tokens.length - 1) return refuse("more than one statement");
    tokens = tokens.slice(0, semi);
  }
  if (tokens.length === 0) return refuse("empty statement");
  const forbidden = (name: string) =>
    !(tables.sequences && SEQUENCE_FUNCTIONS.has(name)) &&
    forbiddenFunction(name);

  const lead = wordOf(tokens[0]);
  if (!lead || !ALLOWED_LEADS.has(lead)) {
    return refuse(`${lead ?? "that statement"} is not allowed`);
  }

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.kind === "word") {
      const word = token.value.toLowerCase();
      const following = tokens[index + 1];
      const isCall = following?.kind === "punct" && following.value === "(";
      if (forbidden(word) && isCall) {
        return refuse(`${word} is not allowed`);
      }
      if (FORBIDDEN_WORDS.has(word)) {
        // "do update set" and "on conflict do nothing" are upserts, and
        // "update ... set" is a normal update. Anything else using these is
        // refused.
        const upsert =
          (word === "do" &&
            (wordOf(following) === "update" ||
              wordOf(following) === "nothing") &&
            tokens.slice(0, index).some((t) => wordOf(t) === "conflict")) ||
          (word === "set" && isSetClause(tokens, index));
        if (!upsert) return refuse(`${word} is not allowed`);
      }
    }
    if (token.kind === "name") {
      // A quoted function name is still a call.
      const value = token.value.toLowerCase();
      const following = tokens[index + 1];
      if (
        forbidden(value) &&
        following?.kind === "punct" &&
        following.value === "("
      ) {
        return refuse(`${value} is not allowed`);
      }
    }
    if (token.kind === "word") {
      // Catalog reads are refused wherever they appear, not only after FROM.
      const value = token.value.toLowerCase();
      if (
        value.startsWith("sqlite_") ||
        value === "information_schema" ||
        value === "pg_catalog" ||
        value === "performance_schema"
      ) {
        return refuse(`${value} is part of the database catalog`);
      }
    }
  }

  return checkTables(tokens, tables.own, readOnly, dialect);
}

/** Words that end a table list (or a join condition inside one). */
const LIST_ENDS = new Set([
  "where",
  "group",
  "order",
  "limit",
  "having",
  "union",
  "intersect",
  "except",
  "set",
  "returning",
  "window",
  "offset",
  "fetch",
  "for",
  "using",
  "on",
]);

/** Words that start a join inside a table list. */
const JOIN_WORDS = new Set([
  "join",
  "straight_join",
  "natural",
  "inner",
  "left",
  "right",
  "full",
  "cross",
  "outer",
]);

/** Words that start a query, so a FROM in a group that starts with one is a query's FROM. */
const QUERY_STARTS = new Set([
  "select",
  "with",
  "values",
  "insert",
  "update",
  "delete",
]);

/** Functions that take FROM as part of their arguments. */
const FROM_ARGUMENT_FUNCTIONS = new Set([
  "extract",
  "substring",
  "substr",
  "trim",
  "overlay",
]);

/** MySQL words allowed between DELETE or UPDATE and what follows. */
const INSERT_MODIFIERS = new Set([
  "low_priority",
  "high_priority",
  "delayed",
  "ignore",
]);
const DML_MODIFIERS = new Set(["low_priority", "quick", "ignore"]);

interface Cte {
  name: string;
  bodyStart: number;
  bodyEnd: number;
  scopeEnd: number;
  recursive: boolean;
}

function isPunct(token: Token | undefined, value: string): boolean {
  return token?.kind === "punct" && token.value === value;
}

function tableName(token: Token | undefined): string | null {
  return token?.kind === "word" || token?.kind === "name"
    ? nameOf(token)
    : null;
}

/**
 * Every name in table position must be the plugin's own table, a granted ref
 * (reads only) or a CTE in scope (reads only). Whole table lists are walked:
 * commas, parenthesized groups, joins and what follows their conditions.
 * Anything that is not plainly a table, an alias or a clause word fails
 * closed.
 */
function checkTables(
  tokens: Token[],
  own: TableNames,
  readOnly: ReadonlySet<string>,
  dialect: SqlDialect,
): SqlGuardResult {
  const closes = new Map<number, number>();
  const groupOf: number[] = [];
  const stack: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (isPunct(tokens[i], ")")) {
      const open = stack.pop();
      if (open === undefined) return refuse("unbalanced parentheses");
      closes.set(open, i);
    }
    groupOf.push(stack.length ? stack[stack.length - 1] : -1);
    if (isPunct(tokens[i], "(")) stack.push(i);
  }
  if (stack.length) return refuse("unbalanced parentheses");
  const groupEnd = (open: number) =>
    open < 0 ? tokens.length : (closes.get(open) ?? tokens.length);

  const ctes: Cte[] = [];
  for (let w = 0; w < tokens.length; w++) {
    if (wordOf(tokens[w]) !== "with") continue;
    let j = w + 1;
    const recursive = wordOf(tokens[j]) === "recursive";
    if (recursive) j++;
    for (;;) {
      const name = nameOf(tokens[j]);
      if (!name) break;
      j++;
      if (isPunct(tokens[j], "(")) j = groupEnd(j) + 1;
      if (wordOf(tokens[j]) !== "as") break;
      j++;
      while (
        wordOf(tokens[j]) === "not" ||
        wordOf(tokens[j]) === "materialized"
      ) {
        j++;
      }
      if (!isPunct(tokens[j], "(")) break;
      const bodyEnd = groupEnd(j);
      ctes.push({
        name,
        bodyStart: j,
        bodyEnd,
        scopeEnd: groupEnd(groupOf[w]),
        recursive,
      });
      j = bodyEnd + 1;
      if (!isPunct(tokens[j], ",")) break;
      j++;
    }
  }
  // A CTE name means the CTE only after its body and inside the statement
  // that declares it (or inside its own body when recursive). Anywhere else
  // the same name reaches the real table.
  const cteAt = (name: string, at: number) =>
    ctes.some(
      (c) =>
        c.name === name &&
        ((at > c.bodyEnd && at < c.scopeEnd) ||
          (c.recursive && at > c.bodyStart && at < c.bodyEnd)),
    );

  const seen: string[] = [];
  const joinsDone = new Set<number>();
  type Step = number | SqlGuardResult;

  const check = (name: string, at: number, write: boolean): Step => {
    seen.push(name);
    if (own.has(name)) return at + 1;
    if (!write && (readOnly.has(name) || cteAt(name, at))) return at + 1;
    return refuse(
      write && (readOnly.has(name) || cteAt(name, at))
        ? `table ${name} is read only`
        : `table ${name} is not this plugin's`,
      seen,
    );
  };

  // One table reference: a name, a subquery, a parenthesized table list or a
  // table function, then an optional alias.
  const item = (start: number, write: boolean): Step => {
    let j = start;
    while (wordOf(tokens[j]) === "lateral" || wordOf(tokens[j]) === "only") {
      j++;
    }
    if (isPunct(tokens[j], "(")) {
      const end = groupEnd(j);
      if (QUERY_STARTS.has(wordOf(tokens[j + 1]) ?? "")) {
        if (write) return refuse("a subquery cannot be written to", seen);
      } else {
        const inner = list(j + 1, end, write);
        if (typeof inner !== "number") return inner;
        if (inner !== end) {
          return refuse("unexpected text in a table list", seen);
        }
      }
      j = end + 1;
    } else {
      const name = tableName(tokens[j]);
      if (!name) return refuse("expected a table name", seen);
      if (isPunct(tokens[j + 1], ".")) {
        return refuse("schema qualified names are not allowed", seen);
      }
      if (isPunct(tokens[j + 1], "(")) {
        // A function in FROM (json_each(...), generate_series(...)).
        if (write) return refuse("expected a table name", seen);
        if (forbiddenFunction(name)) {
          return refuse(`${name} is not allowed`, seen);
        }
        j = groupEnd(j + 1) + 1;
      } else {
        const next = check(name, j, write);
        if (typeof next !== "number") return next;
        j = next;
      }
    }
    // Alias, with an optional column list.
    let aliased = false;
    if (wordOf(tokens[j]) === "as") {
      if (!tableName(tokens[j + 1])) return refuse("expected an alias", seen);
      j += 2;
      aliased = true;
    } else if (
      tokens[j]?.kind === "name" ||
      (tokens[j]?.kind === "word" &&
        !LIST_ENDS.has(wordOf(tokens[j]) ?? "") &&
        !JOIN_WORDS.has(wordOf(tokens[j]) ?? ""))
    ) {
      j++;
      aliased = true;
    }
    if (aliased && !write && isPunct(tokens[j], "(")) j = groupEnd(j) + 1;
    return j;
  };

  // A join condition: up to the next comma, join or clause word at this depth.
  const condition = (start: number, stop: number): number => {
    let j = start;
    while (j < stop) {
      const token = tokens[j];
      if (isPunct(token, "(")) {
        j = groupEnd(j) + 1;
        continue;
      }
      if (isPunct(token, ",") || isPunct(token, ")")) return j;
      const word = wordOf(token);
      if (
        word &&
        !isPunct(tokens[j + 1], "(") &&
        word !== "on" &&
        word !== "using" &&
        (LIST_ENDS.has(word) || JOIN_WORDS.has(word))
      ) {
        return j;
      }
      j++;
    }
    return j;
  };

  // A table list: items joined by commas or joins, up to a clause word.
  const list = (start: number, stop: number, write: boolean): Step => {
    let j = start;
    for (;;) {
      const next = item(j, write);
      if (typeof next !== "number") return next;
      j = next;
      while (JOIN_WORDS.has(wordOf(tokens[j]) ?? "")) {
        while (
          JOIN_WORDS.has(wordOf(tokens[j]) ?? "") &&
          wordOf(tokens[j]) !== "join" &&
          wordOf(tokens[j]) !== "straight_join"
        ) {
          j++;
        }
        if (
          wordOf(tokens[j]) !== "join" &&
          wordOf(tokens[j]) !== "straight_join"
        ) {
          return refuse("expected join", seen);
        }
        joinsDone.add(j);
        const joined = item(j + 1, write);
        if (typeof joined !== "number") return joined;
        j = joined;
        if (wordOf(tokens[j]) === "on") {
          j = condition(j + 1, stop);
        } else if (wordOf(tokens[j]) === "using") {
          if (!isPunct(tokens[j + 1], "(")) {
            return refuse("expected join columns", seen);
          }
          j = groupEnd(j + 1) + 1;
        }
      }
      if (isPunct(tokens[j], ",")) {
        j++;
        continue;
      }
      if (j >= stop || isPunct(tokens[j], ")")) return j;
      // SQLite takes a condition after a comma too, with more tables after it.
      if (wordOf(tokens[j]) === "on" && !isUpsert(tokens, j)) {
        return refuse("on needs a join", seen);
      }
      if (LIST_ENDS.has(wordOf(tokens[j]) ?? "")) return j;
      return refuse("unexpected text after a table", seen);
    }
  };

  for (let index = 0; index < tokens.length; index++) {
    const keyword = wordOf(tokens[index]);
    const prev = wordOf(tokens[index - 1]);
    const group = groupOf[index];

    // MySQL takes "insert users ..." with no into, which would name a table
    // nothing below looks at.
    if (
      (keyword === "insert" || keyword === "replace") &&
      prev !== "or" &&
      !isPunct(tokens[index - 1], ".") &&
      !isPunct(tokens[index + 1], "(")
    ) {
      let j = index + 1;
      if (wordOf(tokens[j]) === "or") j += 2;
      while (INSERT_MODIFIERS.has(wordOf(tokens[j]) ?? "")) j++;
      if (wordOf(tokens[j]) !== "into") {
        return refuse(`${keyword} must name its table after into`, seen);
      }
      continue;
    }

    // SQLite takes "x in users" as a read of the whole table, in any quotes.
    if (
      keyword === "in" &&
      dialect === "sqlite" &&
      !isPunct(tokens[index + 1], "(")
    ) {
      return refuse("in needs a list or a query", seen);
    }

    if (keyword === "delete") {
      let j = index + 1;
      while (DML_MODIFIERS.has(wordOf(tokens[j]) ?? "")) j++;
      if (wordOf(tokens[j]) !== "from") {
        return refuse("delete must name its table after from", seen);
      }
      continue;
    }

    if (keyword === "update") {
      // Upserts and row locks name no table.
      if (prev === "do" || prev === "for" || prev === "key") continue;
      let j = index + 1;
      if (wordOf(tokens[j]) === "or") j += 2;
      while (DML_MODIFIERS.has(wordOf(tokens[j]) ?? "")) j++;
      // Every table before SET can be written (MySQL multi table update).
      const end = groupEnd(group);
      let set = j;
      while (
        set < end &&
        !(wordOf(tokens[set]) === "set" && groupOf[set] === group)
      ) {
        set++;
      }
      const next = list(j, set, true);
      if (typeof next !== "number") return next;
      if (next !== set) return refuse("unexpected text after a table", seen);
      continue;
    }

    if (keyword === "into" || keyword === "table") {
      const name = tableName(tokens[index + 1]);
      if (!name) return refuse("expected a table name", seen);
      if (isPunct(tokens[index + 2], ".")) {
        return refuse("schema qualified names are not allowed", seen);
      }
      const next = check(name, index + 1, keyword === "into");
      if (typeof next !== "number") return next;
      continue;
    }

    if (keyword === "join" || keyword === "straight_join") {
      // Joins are walked with their table list; one found any other way is
      // checked on its own.
      if (joinsDone.has(index)) continue;
      const next = item(index + 1, false);
      if (typeof next !== "number") return next;
      continue;
    }

    if (keyword === "using") {
      // JOIN ... USING (columns) is a join condition, walked with its list.
      // DELETE FROM t USING lists more tables to read.
      let clause: string | null = null;
      for (let back = index - 1; back >= 0; back--) {
        if (groupOf[back] !== group) continue;
        const word = wordOf(tokens[back]);
        if (word === "from" || word === "join" || word === "straight_join") {
          clause = word;
          break;
        }
      }
      if (clause !== "from") continue;
      const next = list(index + 1, groupEnd(group), false);
      if (typeof next !== "number") return next;
      continue;
    }

    if (keyword === "from") {
      // IS [NOT] DISTINCT FROM is an operator.
      if (prev === "distinct") continue;
      // EXTRACT(x FROM y), SUBSTRING(x FROM n) and TRIM(x FROM y) take FROM
      // as an argument.
      if (
        group >= 0 &&
        FROM_ARGUMENT_FUNCTIONS.has(wordOf(tokens[group - 1]) ?? "") &&
        !QUERY_STARTS.has(wordOf(tokens[group + 1]) ?? "")
      ) {
        continue;
      }
      let back = index - 1;
      while (DML_MODIFIERS.has(wordOf(tokens[back]) ?? "")) back--;
      const write = wordOf(tokens[back]) === "delete";
      const next = list(index + 1, groupEnd(group), write);
      if (typeof next !== "number") return next;
    }
  }
  return { ok: true, tables: seen };
}

/** "on" as in ON CONFLICT (id) DO or ON DUPLICATE KEY, after INSERT SELECT. */
function isUpsert(tokens: Token[], index: number): boolean {
  const next = tokens[index + 2];
  const word = wordOf(tokens[index + 1]);
  if (word === "duplicate") return wordOf(next) === "key";
  return (
    word === "conflict" &&
    (isPunct(next, "(") || wordOf(next) === "do" || wordOf(next) === "on")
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
  own: TableNames,
  dialect: SqlDialect,
  lasting = false,
): SqlGuardResult & { plain: string } {
  let tokens: Token[];
  try {
    tokens = tokenize(sql, dialect);
  } catch (error) {
    return { ...refuse((error as Error).message), plain: "" };
  }
  const verdict = checkMigration(sql, tokens, own, dialect, lasting);
  return { ...verdict, plain: plainSql(tokens) };
}

function checkMigration(
  sql: string,
  tokens: Token[],
  own: TableNames,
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
