/** Finds every table a plugin's SQL statement names, for sql-guard.ts. */
import {
  asciiLower,
  isPunct,
  nameOf,
  type SqlDialect,
  type Token,
  wordOf,
} from "./sql-reader.js";

/** Table names, lower case. */
export type SqlTables = Pick<ReadonlySet<string>, "has">;

interface TableRules {
  /** The plugin's own tables: read and write. */
  own: SqlTables;
  /** Core tables it was granted: read only. */
  readOnly: SqlTables;
  dialect: SqlDialect;
}

interface TableVerdict {
  ok: boolean;
  reason?: string;
  tables: string[];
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

/** What can follow UNION, INTERSECT and EXCEPT. */
const SET_OPERANDS = new Set([
  "all",
  "distinct",
  "select",
  "values",
  "with",
  "table",
]);

/**
 * Functions that may stand where a table does. They only read their
 * arguments. A list of what is allowed, since SQLite also calls virtual
 * tables this way.
 */
const TABLE_FUNCTIONS = new Set([
  "generate_series",
  "generate_subscripts",
  "json_each",
  "json_each_text",
  "json_table",
  "json_tree",
  "json_array_elements",
  "json_array_elements_text",
  "json_object_keys",
  "json_populate_record",
  "json_populate_recordset",
  "json_to_record",
  "json_to_recordset",
  "jsonb_each",
  "jsonb_each_text",
  "jsonb_tree",
  "jsonb_array_elements",
  "jsonb_array_elements_text",
  "jsonb_object_keys",
  "jsonb_path_query",
  "jsonb_populate_record",
  "jsonb_populate_recordset",
  "jsonb_to_record",
  "jsonb_to_recordset",
  "regexp_matches",
  "regexp_split_to_table",
  "string_to_table",
  "unnest",
]);

/** Functions that take FROM as part of their arguments. */
const FROM_ARGUMENT_FUNCTIONS = new Set([
  "extract",
  "substring",
  "substr",
  "trim",
  "overlay",
]);

/** MySQL words allowed between INSERT, DELETE or UPDATE and what follows. */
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

class Refused extends Error {}

function isJoin(word: string | null): boolean {
  return word === "join" || word === "straight_join";
}

/**
 * The name a CTE goes by, as the database compares it. A name that only
 * differs in case can be a real table to Postgres and MySQL.
 */
function cteName(token: Token, dialect: SqlDialect): string {
  const { value } = token as { value: string };
  if (dialect === "sqlite") return asciiLower(value);
  return dialect === "postgres" && token.kind === "word"
    ? asciiLower(value)
    : value;
}

/** "on" as in ON CONFLICT (id) DO or ON DUPLICATE KEY, after INSERT SELECT. */
function isUpsert(tokens: Token[], index: number): boolean {
  if (wordOf(tokens[index]) !== "on") return false;
  const next = tokens[index + 2];
  const word = wordOf(tokens[index + 1]);
  if (word === "duplicate") return wordOf(next) === "key";
  return (
    word === "conflict" &&
    (isPunct(next, "(") || wordOf(next) === "do" || wordOf(next) === "on")
  );
}

/** Which "(" each token sits in, and where each "(" closes. */
class Groups {
  private readonly closes = new Map<number, number>();
  /** The "(" around each token, or -1. */
  readonly of: number[] = [];

  constructor(private readonly tokens: Token[]) {
    const stack: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      if (isPunct(tokens[i], ")")) {
        const open = stack.pop();
        if (open === undefined) throw new Refused("unbalanced parentheses");
        this.closes.set(open, i);
      }
      this.of.push(stack.length ? stack[stack.length - 1] : -1);
      if (isPunct(tokens[i], "(")) stack.push(i);
    }
    if (stack.length) throw new Refused("unbalanced parentheses");
  }

  /** The ")" of a "(", or the end of the statement for -1. */
  end(open: number): number {
    return this.closes.get(open) ?? this.tokens.length;
  }
}

/** Every CTE the statement declares, with where its name means the CTE. */
function findCtes(tokens: Token[], groups: Groups, dialect: SqlDialect): Cte[] {
  const ctes: Cte[] = [];
  for (let at = 0; at < tokens.length; at++) {
    if (wordOf(tokens[at]) !== "with") continue;
    const scopeEnd = cteScopeEnd(tokens, groups, at);
    const recursive = wordOf(tokens[at + 1]) === "recursive";
    let j = at + (recursive ? 2 : 1);
    while (nameOf(tokens[j]) !== null) {
      const name = cteName(tokens[j], dialect);
      j++;
      if (isPunct(tokens[j], "(")) j = groups.end(j) + 1;
      if (wordOf(tokens[j]) !== "as") break;
      j++;
      while (/^(?:not|materialized)$/.test(wordOf(tokens[j]) ?? "")) j++;
      if (!isPunct(tokens[j], "(")) break;
      const bodyEnd = groups.end(j);
      ctes.push({ name, bodyStart: j, bodyEnd, scopeEnd, recursive });
      if (!isPunct(tokens[bodyEnd + 1], ",")) break;
      j = bodyEnd + 2;
    }
  }
  return ctes;
}

/**
 * A WITH at the start counts for its whole statement. In INSERT INTO t WITH
 * ... it belongs to the SELECT alone, and the upsert and RETURNING after it
 * see the real tables.
 */
function cteScopeEnd(tokens: Token[], groups: Groups, at: number): number {
  const group = groups.of[at];
  const end = groups.end(group);
  if (at === group + 1) return end;
  for (let i = at; i < end; i++) {
    if (groups.of[i] !== group) continue;
    if (wordOf(tokens[i]) === "returning" || isUpsert(tokens, i)) return i;
  }
  return end;
}

/**
 * Every name in table position must be the plugin's own table, a granted ref
 * (reads only) or a CTE in scope (reads only). Whole table lists are walked:
 * commas, parenthesized groups, joins and what follows their conditions.
 * Anything that is not plainly a table, an alias or a clause word fails
 * closed.
 */
class TableWalk {
  readonly seen: string[] = [];
  private readonly groups: Groups;
  private readonly ctes: Cte[];
  private readonly joinsDone = new Set<number>();

  constructor(
    private readonly tokens: Token[],
    private readonly rules: TableRules,
  ) {
    this.groups = new Groups(tokens);
    this.ctes = findCtes(tokens, this.groups, rules.dialect);
  }

  run(): void {
    for (let index = 0; index < this.tokens.length; index++) {
      switch (this.word(index)) {
        case "insert":
        case "replace":
          this.insert(index);
          break;
        case "in":
          this.membership(index);
          break;
        case "delete":
          this.delete(index);
          break;
        case "update":
          this.update(index);
          break;
        case "into":
          this.named(index + 1, true);
          break;
        case "table":
          this.named(index + 1, false);
          break;
        case "join":
        case "straight_join":
          // Joins are walked with their table list.
          if (!this.joinsDone.has(index)) throw new Refused("unexpected join");
          break;
        case "using":
          this.using(index);
          break;
        case "from":
          this.from(index);
          break;
      }
    }
  }

  private word(at: number): string | null {
    return wordOf(this.tokens[at]);
  }

  private punct(at: number, value: string): boolean {
    return isPunct(this.tokens[at], value);
  }

  private skip(at: number, words: ReadonlySet<string>): number {
    let j = at;
    while (words.has(this.word(j) ?? "")) j++;
    return j;
  }

  /**
   * A CTE name means the CTE only after its body and inside the statement
   * that declares it (or inside its own body when recursive). Anywhere else
   * the same name reaches the real table.
   */
  private isCte(at: number): boolean {
    const name = cteName(this.tokens[at], this.rules.dialect);
    return this.ctes.some(
      (cte) =>
        cte.name === name &&
        ((at > cte.bodyEnd && at < cte.scopeEnd) ||
          (cte.recursive && at > cte.bodyStart && at < cte.bodyEnd)),
    );
  }

  /** One plain table name. Returns what comes after it. */
  private named(at: number, write: boolean): number {
    const name = nameOf(this.tokens[at]);
    if (name === null) throw new Refused("expected a table name");
    if (this.punct(at + 1, ".")) {
      throw new Refused("schema qualified names are not allowed");
    }
    this.seen.push(name);
    if (this.rules.own.has(name)) return at + 1;
    const readable = this.rules.readOnly.has(name) || this.isCte(at);
    if (readable && !write) return at + 1;
    throw new Refused(
      readable
        ? `table ${name} is read only`
        : `table ${name} is not this plugin's`,
    );
  }

  /**
   * One table reference: a name, a subquery, a parenthesized table list or a
   * table function, then an optional alias.
   */
  private item(start: number, write: boolean): number {
    let j = start;
    while (this.word(j) === "lateral" || this.word(j) === "only") j++;
    if (this.punct(j, "(")) {
      j = this.itemGroup(j, write);
    } else {
      const name = nameOf(this.tokens[j]);
      j =
        name !== null && this.punct(j + 1, "(")
          ? this.tableFunction(name, j, write)
          : this.named(j, write);
    }
    return this.alias(j, write);
  }

  private itemGroup(open: number, write: boolean): number {
    const end = this.groups.end(open);
    if (QUERY_STARTS.has(this.word(open + 1) ?? "")) {
      if (write) throw new Refused("a subquery cannot be written to");
    } else if (this.list(open + 1, end, write) !== end) {
      throw new Refused("unexpected text in a table list");
    }
    return end + 1;
  }

  /** A function in FROM (json_each(...), generate_series(...)). */
  private tableFunction(name: string, at: number, write: boolean): number {
    if (write) throw new Refused("expected a table name");
    if (!TABLE_FUNCTIONS.has(name)) {
      throw new Refused(`${name} is not allowed`);
    }
    return this.groups.end(at + 1) + 1;
  }

  /** An optional alias, with an optional column list. */
  private alias(at: number, write: boolean): number {
    let j = at;
    const word = this.word(j);
    if (word === "as") {
      if (nameOf(this.tokens[j + 1]) === null) {
        throw new Refused("expected an alias");
      }
      j += 2;
    } else if (
      this.tokens[j]?.kind === "name" ||
      (word !== null && !LIST_ENDS.has(word) && !JOIN_WORDS.has(word))
    ) {
      j++;
    } else {
      return j;
    }
    return !write && this.punct(j, "(") ? this.groups.end(j) + 1 : j;
  }

  /** A join condition: up to the next comma, join or clause word at this depth. */
  private condition(start: number, stop: number): number {
    let j = start;
    while (j < stop) {
      if (this.punct(j, "(")) {
        j = this.groups.end(j) + 1;
        continue;
      }
      if (this.punct(j, ",") || this.punct(j, ")")) return j;
      const word = this.word(j);
      if (
        word !== null &&
        !this.punct(j + 1, "(") &&
        word !== "on" &&
        word !== "using" &&
        (LIST_ENDS.has(word) || JOIN_WORDS.has(word))
      ) {
        return j;
      }
      j++;
    }
    return j;
  }

  /** The joins after one item of a table list. */
  private joins(start: number, stop: number, write: boolean): number {
    let j = start;
    while (JOIN_WORDS.has(this.word(j) ?? "")) {
      while (JOIN_WORDS.has(this.word(j) ?? "") && !isJoin(this.word(j))) j++;
      if (!isJoin(this.word(j))) throw new Refused("expected join");
      this.joinsDone.add(j);
      j = this.item(j + 1, write);
      if (this.word(j) === "on") {
        j = this.condition(j + 1, stop);
      } else if (this.word(j) === "using") {
        if (!this.punct(j + 1, "(")) throw new Refused("expected join columns");
        j = this.groups.end(j + 1) + 1;
      }
    }
    return j;
  }

  /** A table list: items joined by commas or joins, up to a clause word. */
  private list(start: number, stop: number, write: boolean): number {
    let j = this.joins(this.item(start, write), stop, write);
    while (this.punct(j, ",")) {
      j = this.joins(this.item(j + 1, write), stop, write);
    }
    if (j >= stop || this.punct(j, ")")) return j;
    // SQLite takes a condition after a comma too, with more tables after it.
    if (this.word(j) === "on" && !isUpsert(this.tokens, j)) {
      throw new Refused("on needs a join");
    }
    if (LIST_ENDS.has(this.word(j) ?? "") && this.isClause(j, write)) return j;
    throw new Refused("unexpected text after a table");
  }

  /**
   * Is this word really the clause it looks like? Some databases take a few of
   * them as an alias or a column too, and then more tables can follow.
   */
  private isClause(at: number, write: boolean): boolean {
    const { dialect } = this.rules;
    const next = this.word(at + 1);
    switch (this.word(at)) {
      case "union":
      case "intersect":
      case "except":
        return this.punct(at + 1, "(") || SET_OPERANDS.has(next ?? "");
      case "window":
        return this.word(at + 2) === "as";
      case "offset":
      case "fetch":
        return dialect === "postgres";
      case "for":
        return dialect !== "sqlite";
      case "returning":
        return dialect !== "mysql" || write;
      default:
        return true;
    }
  }

  /**
   * MySQL takes "insert users ..." with no into, which would name a table
   * nothing else here looks at.
   */
  private insert(index: number): void {
    if (this.word(index - 1) === "or" || this.punct(index + 1, "(")) return;
    let j = index + 1;
    if (this.word(j) === "or") j += 2;
    j = this.skip(j, INSERT_MODIFIERS);
    if (this.word(j) !== "into") {
      throw new Refused(`${this.word(index)} must name its table after into`);
    }
  }

  /** SQLite takes "x in users" as a read of the whole table, in any quotes. */
  private membership(index: number): void {
    if (this.rules.dialect === "sqlite" && !this.punct(index + 1, "(")) {
      throw new Refused("in needs a list or a query");
    }
  }

  private delete(index: number): void {
    if (this.word(this.skip(index + 1, DML_MODIFIERS)) !== "from") {
      throw new Refused("delete must name its table after from");
    }
  }

  private update(index: number): void {
    // Upserts and row locks name no table.
    const before = this.word(index - 1);
    if (before === "do" || before === "for" || before === "key") return;
    let j = index + 1;
    if (this.word(j) === "or") j += 2;
    j = this.skip(j, DML_MODIFIERS);
    // Every table before SET can be written (MySQL multi table update).
    const group = this.groups.of[index];
    const end = this.groups.end(group);
    let set = j;
    while (
      set < end &&
      !(this.word(set) === "set" && this.groups.of[set] === group)
    ) {
      set++;
    }
    if (this.list(j, set, true) !== set) {
      throw new Refused("unexpected text after a table");
    }
  }

  /**
   * JOIN ... USING (columns) is a join condition, walked with its list.
   * DELETE FROM t USING lists more tables to read.
   */
  private using(index: number): void {
    const group = this.groups.of[index];
    for (let back = index - 1; back >= 0; back--) {
      if (this.groups.of[back] !== group) continue;
      if (isJoin(this.word(back))) return;
      if (this.word(back) === "from") {
        this.list(index + 1, this.groups.end(group), false);
        return;
      }
    }
  }

  private from(index: number): void {
    const group = this.groups.of[index];
    if (this.isDistinctFrom(index)) return;
    // EXTRACT(x FROM y), SUBSTRING(x FROM n) and TRIM(x FROM y) take FROM
    // as an argument.
    if (
      group >= 0 &&
      FROM_ARGUMENT_FUNCTIONS.has(this.word(group - 1) ?? "") &&
      !QUERY_STARTS.has(this.word(group + 1) ?? "")
    ) {
      return;
    }
    let back = index - 1;
    while (DML_MODIFIERS.has(this.word(back) ?? "")) back--;
    const write = this.word(back) === "delete";
    this.list(index + 1, this.groups.end(group), write);
  }

  /** IS [NOT] DISTINCT FROM is an operator, distinct alone can be an alias. */
  private isDistinctFrom(index: number): boolean {
    if (this.word(index - 1) !== "distinct") return false;
    const before = this.word(index - 2);
    return (
      before === "is" || (before === "not" && this.word(index - 3) === "is")
    );
  }
}

export function checkTables(tokens: Token[], rules: TableRules): TableVerdict {
  let walk: TableWalk | null = null;
  try {
    walk = new TableWalk(tokens, rules);
    walk.run();
    return { ok: true, tables: walk.seen };
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { ok: false, reason: error.message, tables: walk?.seen ?? [] };
  }
}
