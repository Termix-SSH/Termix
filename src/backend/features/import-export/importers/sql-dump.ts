/**
 * Reads the rows of named tables out of a plain SQL dump, as `sqlite3 .dump`,
 * mysqldump and pg_dump write them. It only reads values. Nothing is run.
 */

import { ImportFormatError } from "./types.js";

export type SqlValue = string | Buffer | null;
export type SqlRow = Record<string, SqlValue>;

/** A value is wrapped twice at most, in a dump of any of the three. */
const MAX_DEPTH = 8;

const TABLE_CONSTRAINTS = new Set([
  "PRIMARY",
  "UNIQUE",
  "KEY",
  "INDEX",
  "CONSTRAINT",
  "FOREIGN",
  "CHECK",
  "FULLTEXT",
  "SPATIAL",
  "EXCLUDE",
]);

const ESCAPES: Record<string, string> = {
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
  Z: "\x1a",
};

/** A dump has a CREATE, INSERT or COPY line for the table. */
export function mentionsTable(text: string, table: string): boolean {
  return new RegExp(
    `^(?:INSERT(?:\\s+OR\\s+\\w+|\\s+IGNORE)?\\s+INTO|COPY|CREATE TABLE(?:\\s+IF NOT EXISTS)?)\\s+(?:[\`"]?\\w+[\`"]?\\.)?[\`"]?${table}\\b`,
    "im",
  ).test(text);
}

/** MySQL escapes with backslashes, SQLite and PostgreSQL don't. */
function isMysql(text: string): boolean {
  if (/^-- (?:MySQL|MariaDB) dump|^\/\*M?!\d{5}|^\) ENGINE=/m.test(text)) {
    return true;
  }
  return /^INSERT INTO `/m.test(text) && !/^PRAGMA /m.test(text);
}

function unescapeAt(text: string, at: number): [string, number] {
  const next = text[at] ?? "";
  const numeric =
    /^(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{4})|([0-7]{1,3}))/.exec(
      text.slice(at, at + 5),
    );
  if (numeric) {
    const [all, hex, unicode, octal] = numeric;
    const code = octal
      ? Number.parseInt(octal, 8)
      : Number.parseInt(hex ?? unicode, 16);
    return [String.fromCharCode(code), all.length];
  }
  return [ESCAPES[next] ?? next, 1];
}

function unescapeText(text: string): string {
  let out = "";
  let from = 0;
  let at = text.indexOf("\\");
  while (at !== -1) {
    const [char, length] = unescapeAt(text, at + 1);
    out += text.slice(from, at) + char;
    from = at + 1 + length;
    at = text.indexOf("\\", from);
  }
  return out + text.slice(from);
}

/** sqlite3's unistr(): \XXXX, \uXXXX, \+XXXXXX, \UXXXXXXXX and \\. */
function unistr(text: string): string {
  return text.replace(
    /\\(\\|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|\+[0-9a-fA-F]{6}|[0-9a-fA-F]{4})/g,
    (_, code: string) => {
      if (code === "\\") return "\\";
      const point = Number.parseInt(code.replace(/^[uU+]/, ""), 16);
      return point <= 0x10ffff ? String.fromCodePoint(point) : "";
    },
  );
}

/** The few calls a dump uses to write text. Anything else reads as nothing. */
function called(name: string, args: SqlValue[]): SqlValue {
  const [first, from, to] = args.map((arg) =>
    typeof arg === "string" ? arg : "",
  );
  if (name === "unistr") return unistr(first);
  if (name === "char") {
    const code = Number(first);
    return code >= 0 && code <= 0xffff ? String.fromCharCode(code) : "";
  }
  // Only ever puts one character back for a marker, so it can't grow.
  if (name === "replace" && from && to.length <= from.length) {
    return first.split(from).join(to);
  }
  return null;
}

class Dump {
  private at = 0;
  private readonly columns = new Map<string, string[]>();
  readonly rows = new Map<string, SqlRow[]>();

  constructor(
    private readonly text: string,
    private readonly mysql: boolean,
    wanted: string[],
  ) {
    for (const table of wanted) this.rows.set(table, []);
  }

  private cut(): never {
    throw new ImportFormatError(
      "unreadable",
      "The SQL dump is cut off or is not a plain SQL dump",
    );
  }

  private done(): boolean {
    return this.at >= this.text.length;
  }

  private match(pattern: RegExp): string | null {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.text);
    if (!found) return null;
    this.at = pattern.lastIndex;
    return found[0];
  }

  private skipPast(marker: string): void {
    const end = this.text.indexOf(marker, this.at);
    this.at = end === -1 ? this.text.length : end + marker.length;
  }

  private skipSpace(): void {
    for (;;) {
      this.match(/\s+/y);
      if (this.text.startsWith("--", this.at)) this.skipPast("\n");
      else if (this.mysql && this.text[this.at] === "#") this.skipPast("\n");
      else if (this.text.startsWith("/*", this.at)) this.skipPast("*/");
      else return;
    }
  }

  private take(char: string): boolean {
    this.skipSpace();
    if (this.text[this.at] !== char) return false;
    this.at++;
    return true;
  }

  private expect(char: string): void {
    if (!this.take(char)) this.cut();
  }

  private word(): string {
    this.skipSpace();
    return this.match(/[A-Za-z_][\w$]*/y) ?? "";
  }

  private quotedName(): string | null {
    const open = this.text[this.at];
    if (open !== '"' && open !== "`" && open !== "[") return null;
    const close = open === "[" ? "]" : open;
    const end = this.text.indexOf(close, this.at + 1);
    if (end === -1) this.cut();
    const name = this.text.slice(this.at + 1, end);
    this.at = end + 1;
    return name;
  }

  private name(): string {
    this.skipSpace();
    return this.quotedName() ?? this.word();
  }

  private tableName(): string {
    let name = this.name();
    while (this.take(".")) name = this.name();
    return name.toLowerCase();
  }

  /** A quoted string, starting at its opening quote. */
  private string(escapes: boolean): string {
    this.at++;
    let out = "";
    const plain = escapes ? /[^'\\]*/y : /[^']*/y;
    for (;;) {
      out += this.match(plain) ?? "";
      if (this.done()) this.cut();
      if (this.text[this.at] === "\\") {
        const [char, length] = unescapeAt(this.text, this.at + 1);
        out += char;
        this.at += 1 + length;
      } else if (this.text[this.at + 1] === "'") {
        out += "'";
        this.at += 2;
      } else {
        this.at++;
        return out;
      }
    }
  }

  private prefixed(): SqlValue | undefined {
    const prefix = this.match(/[eEnNxXbB](?=')/y)?.toLowerCase();
    if (prefix === undefined) return undefined;
    if (prefix === "x") return Buffer.from(this.string(false), "hex");
    return this.string(prefix === "e" || this.mysql);
  }

  private value(depth: number): SqlValue {
    if (depth > MAX_DEPTH) this.cut();
    this.skipSpace();
    if (this.text[this.at] === "'") return this.string(this.mysql);
    const prefixed = this.prefixed();
    if (prefixed !== undefined) return prefixed;
    const hex = this.match(/0x[0-9a-fA-F]*/y);
    if (hex !== null) return Buffer.from(hex.slice(2), "hex");
    const number = this.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y);
    if (number !== null) return number;
    return this.wordValue(depth);
  }

  private wordValue(depth: number): SqlValue {
    const word = this.word();
    if (!word) this.cut();
    // MySQL marks a string's character set, as in _binary 'text'.
    if (word.startsWith("_")) return this.value(depth + 1);
    const name = word.toLowerCase();
    if (name === "true") return "1";
    if (name === "false") return "0";
    if (!this.take("(")) return null;
    const args: SqlValue[] = [];
    do args.push(this.value(depth + 1));
    while (this.take(","));
    this.expect(")");
    return called(name, args);
  }

  /** One character, or a whole string or quoted name. */
  private step(): void {
    const char = this.text[this.at];
    if (char === "'") {
      const prefix = this.text[this.at - 1];
      this.string(this.mysql || prefix === "E" || prefix === "e");
    } else if (char === '"' || char === "`") {
      this.quotedName();
    } else {
      const tag = char === "$" ? this.match(/\$[A-Za-z_]*\$/y) : null;
      if (tag) this.skipPast(tag);
      else this.at++;
    }
  }

  private skipStatement(): void {
    for (;;) {
      this.skipSpace();
      if (this.done()) return;
      if (this.text[this.at] === ";") {
        this.at++;
        return;
      }
      this.step();
    }
  }

  private nameList(): string[] | null {
    if (!this.take("(")) return null;
    const names: string[] = [];
    do names.push(this.name().toLowerCase());
    while (this.take(","));
    this.expect(")");
    return names;
  }

  private add(table: string, columns: string[], cells: SqlValue[]): void {
    if (cells.length !== columns.length) this.cut();
    this.rows
      .get(table)!
      .push(Object.fromEntries(columns.map((column, i) => [column, cells[i]])));
  }

  private columnsOf(table: string, listed: string[] | null): string[] {
    const columns = listed ?? this.columns.get(table);
    if (!columns) {
      throw new ImportFormatError(
        "unreadable",
        `The dump has no column names for ${table}. Dump the table with its CREATE TABLE statement`,
      );
    }
    return columns;
  }

  private insert(): void {
    let word = this.word().toUpperCase();
    while (word && word !== "INTO") word = this.word().toUpperCase();
    const table = this.tableName();
    if (!this.rows.has(table)) return this.skipStatement();
    const columns = this.columnsOf(table, this.nameList());
    if (this.word().toUpperCase() !== "VALUES") this.cut();
    do {
      this.expect("(");
      const cells: SqlValue[] = [];
      do cells.push(this.value(0));
      while (this.take(","));
      this.expect(")");
      this.add(table, columns, cells);
    } while (this.take(","));
    this.skipSpace();
    if (this.done()) this.cut();
    this.skipStatement();
  }

  /** Moves past one column definition and says if another follows. */
  private nextColumn(): boolean {
    let open = 0;
    for (;;) {
      this.skipSpace();
      if (this.done()) this.cut();
      const char = this.text[this.at];
      if (open === 0 && (char === "," || char === ")")) {
        this.at++;
        return char === ",";
      }
      if (char === "(") open++;
      if (char === ")") open--;
      this.step();
    }
  }

  private create(): void {
    if (this.word().toUpperCase() !== "TABLE") return this.skipStatement();
    this.match(/\s*IF\s+NOT\s+EXISTS/iy);
    const table = this.tableName();
    if (!this.rows.has(table) || !this.take("(")) return this.skipStatement();
    const columns: string[] = [];
    do {
      this.skipSpace();
      const quoted = this.quotedName();
      const column = quoted ?? this.word();
      if (quoted !== null || !TABLE_CONSTRAINTS.has(column.toUpperCase())) {
        columns.push(column.toLowerCase());
      }
    } while (this.nextColumn());
    this.columns.set(table, columns);
    this.skipStatement();
  }

  private line(): string {
    const end = this.text.indexOf("\n", this.at);
    const line = this.text.slice(this.at, end === -1 ? undefined : end);
    this.at = end === -1 ? this.text.length : end + 1;
    return line.endsWith("\r") ? line.slice(0, -1) : line;
  }

  /** PostgreSQL's COPY ... FROM stdin: a line per row, up to "\.". */
  private copy(): void {
    const table = this.tableName();
    const listed = this.nameList();
    const from = this.at;
    this.skipStatement();
    if (!/\bstdin\b/i.test(this.text.slice(from, this.at))) return;
    this.line();
    const columns = this.rows.has(table) ? this.columnsOf(table, listed) : null;
    for (;;) {
      if (this.done()) this.cut();
      const line = this.line();
      if (line === "\\.") return;
      if (!columns) continue;
      this.add(
        table,
        columns,
        line
          .split("\t")
          .map((cell) => (cell === "\\N" ? null : unescapeText(cell))),
      );
    }
  }

  read(): void {
    for (;;) {
      this.skipSpace();
      if (this.done()) return;
      // psql commands such as \restrict take the whole line.
      if (this.text[this.at] === "\\") {
        this.line();
        continue;
      }
      const word = this.word().toUpperCase();
      if (word === "INSERT" || word === "REPLACE") this.insert();
      else if (word === "CREATE") this.create();
      else if (word === "COPY") this.copy();
      else this.skipStatement();
    }
  }
}

/** The rows of each wanted table, by lower case column name. */
export function readSqlTables(
  text: string,
  tables: string[],
): Map<string, SqlRow[]> {
  const input = text.replace(/^\uFEFF/, "");
  const dump = new Dump(input, isMysql(input), tables);
  dump.read();
  return dump.rows;
}

/** A column as text. */
export function sqlText(value: SqlValue | undefined): string {
  if (typeof value === "string") return value;
  return value ? value.toString("utf8") : "";
}
