/**
 * Splits a plugin's SQL statement into words, names, strings and signs the way
 * the database it goes to does. Strings, comments, quoted names and dollar
 * quotes are understood, so none of them can hide a keyword or a second
 * statement from sql-guard.ts. What a database could read in another way than
 * this does is refused.
 */

export type SqlDialect = "sqlite" | "postgres" | "mysql";

export type Token =
  | { kind: "word"; value: string }
  | { kind: "name"; value: string }
  | { kind: "string"; escaped?: boolean; text?: string }
  | { kind: "param" }
  | { kind: "number" }
  | { kind: "punct"; value: string };

export class SqlTokenError extends Error {}

const IDENT_START = /[A-Za-z_\u0080-\uffff]/;
const IDENT_PART = /[A-Za-z0-9_$\u0080-\uffff]/;
const DIGIT = /[0-9]/;
const BLANK = /[\t-\r ]/;
/** Blank to a person, part of a name to a database. */
const ODD_BLANK = /[^\S\t-\r ]/;
const NUMBER =
  /^(?:0[xX][0-9a-fA-F]+|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)/;
const DOLLAR_TAG = /^\$([A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/;

/** Databases fold A to Z only. toLowerCase would turn other letters into a k. */
export function asciiLower(value: string): string {
  return value.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

/** Reads one kind of token at `at`. Returns where it ends, or -1. */
type Reader = (sql: string, at: number, tokens: Token[]) => number;

function endOfLine(sql: string, at: number, breaks: string): number {
  let i = at;
  while (i < sql.length && !breaks.includes(sql[i])) i++;
  return i;
}

/** The characters that turn -- into a comment for MySQL. */
function isMysqlBlank(code: number): boolean {
  // Past the end is NaN, where MySQL sees a comment too.
  return !(code > 32 && code !== 127);
}

function blockComment(sql: string, at: number, nested: boolean): number {
  let depth = 1;
  let i = at + 2;
  while (i < sql.length && depth > 0) {
    if (nested && sql.startsWith("/*", i)) {
      depth++;
      i += 2;
    } else if (sql.startsWith("*/", i)) {
      depth--;
      i += 2;
    } else {
      i++;
    }
  }
  if (depth > 0) throw new SqlTokenError("unterminated comment");
  return i;
}

/** Where a quoted run that starts after its opening quote ends. */
function closingQuote(
  sql: string,
  from: number,
  quote: string,
  backslash: boolean,
  what: "string" | "name",
): number {
  let i = from;
  while (i < sql.length) {
    if (backslash && sql[i] === "\\") i += 2;
    else if (sql[i] !== quote) i++;
    else if (sql[i + 1] === quote) i += 2;
    else return i;
  }
  throw new SqlTokenError(`unterminated ${what}`);
}

function readString(
  sql: string,
  from: number,
  tokens: Token[],
  backslash: boolean,
  escaped: boolean,
): number {
  // Postgres joins strings split over lines and keeps the first one's
  // rules, so the second would be read differently here.
  const last = tokens[tokens.length - 1];
  if (last?.kind === "string" && last.escaped) {
    throw new SqlTokenError("split strings are not allowed");
  }
  const end = closingQuote(sql, from, "'", backslash, "string");
  tokens.push({ kind: "string", escaped, text: sql.slice(from, end) });
  return end + 1;
}

function quotedName(quote: string): Reader {
  return (sql, at, tokens) => {
    if (sql[at] !== quote) return -1;
    const end = closingQuote(sql, at + 1, quote, false, "name");
    tokens.push({
      kind: "name",
      value: sql.slice(at + 1, end).replaceAll(quote + quote, quote),
    });
    return end + 1;
  };
}

const blank: Reader = (sql, at) => {
  if (ODD_BLANK.test(sql[at])) throw new SqlTokenError("bad character");
  return BLANK.test(sql[at]) ? at + 1 : -1;
};

const plainString: Reader = (sql, at, tokens) =>
  sql[at] === "'" ? readString(sql, at + 1, tokens, false, false) : -1;

/** ?, ?1. */
const questionParam: Reader = (sql, at, tokens) => {
  if (sql[at] !== "?") return -1;
  tokens.push({ kind: "param" });
  return digits(sql, at + 1);
};

function digits(sql: string, at: number): number {
  let i = at;
  while (i < sql.length && DIGIT.test(sql[i])) i++;
  return i;
}

const number: Reader = (sql, at, tokens) => {
  const next = sql[at + 1] ?? "";
  if (!DIGIT.test(sql[at]) && !(sql[at] === "." && DIGIT.test(next))) return -1;
  const found = NUMBER.exec(sql.slice(at, at + 512));
  const end = at + (found?.[0].length ?? 1);
  // 1.0from is a number and a keyword to some databases.
  if (IDENT_PART.test(sql[end] ?? " ")) {
    throw new SqlTokenError("a number must end before a word");
  }
  tokens.push({ kind: "number" });
  return end;
};

const word: Reader = (sql, at, tokens) => {
  if (!IDENT_START.test(sql[at])) return -1;
  let i = at + 1;
  while (i < sql.length && IDENT_PART.test(sql[i])) i++;
  // Right after a dot every word is a name, a.limit included.
  const last = tokens[tokens.length - 1];
  const kind = last?.kind === "punct" && last.value === "." ? "name" : "word";
  tokens.push({ kind, value: sql.slice(at, i) });
  return i;
};

const sign: Reader = (sql, at, tokens) => {
  tokens.push({ kind: "punct", value: sql[at] });
  return at + 1;
};

const sqliteReaders: Reader[] = [
  (sql, at) => (sql.startsWith("--", at) ? endOfLine(sql, at, "\n") : -1),
  (sql, at) => (sql.startsWith("/*", at) ? blockComment(sql, at, false) : -1),
  plainString,
  quotedName('"'),
  quotedName("`"),
  (sql, at, tokens) => {
    if (sql[at] !== "[") return -1;
    const end = sql.indexOf("]", at + 1);
    if (end < 0) throw new SqlTokenError("unterminated name");
    tokens.push({ kind: "name", value: sql.slice(at + 1, end) });
    return end + 1;
  },
  questionParam,
  // :name and @name. SQLite takes $name(anything) and name::name as one
  // parameter, so those are refused.
  (sql, at, tokens) => {
    if (!/[:@$#]/.test(sql[at])) return -1;
    if (/[#$]/.test(sql[at]) || !IDENT_START.test(sql[at + 1] ?? "")) {
      throw new SqlTokenError(`unexpected ${sql[at]}`);
    }
    let i = at + 1;
    while (i < sql.length && IDENT_PART.test(sql[i])) i++;
    if (sql[i] === "(" || sql[i] === ":") {
      throw new SqlTokenError("unexpected text after a parameter");
    }
    tokens.push({ kind: "param" });
    return i;
  },
];

const postgresReaders: Reader[] = [
  // A carriage return ends a comment here as well.
  (sql, at) => (sql.startsWith("--", at) ? endOfLine(sql, at, "\r\n") : -1),
  (sql, at) => (sql.startsWith("/*", at) ? blockComment(sql, at, true) : -1),
  // Names and strings with escapes for characters could spell a name this
  // check never sees.
  (sql, at) => {
    if (/^U&['"]/i.test(sql.slice(at, at + 3))) {
      throw new SqlTokenError("unicode escapes are not allowed");
    }
    return -1;
  },
  (sql, at, tokens) =>
    /^E'/i.test(sql.slice(at, at + 2))
      ? readString(sql, at + 2, tokens, true, true)
      : -1,
  plainString,
  // $$...$$, $tag$...$tag$ and $1.
  (sql, at, tokens) => {
    if (sql[at] !== "$") return -1;
    if (DIGIT.test(sql[at + 1] ?? "")) {
      tokens.push({ kind: "param" });
      return digits(sql, at + 1);
    }
    const tag = DOLLAR_TAG.exec(sql.slice(at))?.[0];
    if (!tag) throw new SqlTokenError("unexpected $");
    const end = sql.indexOf(tag, at + tag.length);
    if (end < 0) throw new SqlTokenError("unterminated dollar quote");
    tokens.push({ kind: "string" });
    return end + tag.length;
  },
  quotedName('"'),
  questionParam,
];

const mysqlReaders: Reader[] = [
  (sql, at) =>
    sql[at] === "#" ||
    (sql.startsWith("--", at) && isMysqlBlank(sql.charCodeAt(at + 2)))
      ? endOfLine(sql, at, "\n")
      : -1,
  // MySQL runs the body of /*! ... */ as code and MariaDB that of
  // /*M! ... */, so refuse them outright.
  (sql, at) => {
    if (!sql.startsWith("/*", at)) return -1;
    if (/^(?:[!+]|M!)/i.test(sql.slice(at + 2, at + 4))) {
      throw new SqlTokenError("executable comments are not allowed");
    }
    return blockComment(sql, at, false);
  },
  (sql, at, tokens) =>
    sql[at] === "'" ? readString(sql, at + 1, tokens, true, false) : -1,
  // ANSI_QUOTES may be off, so a double quoted run is a string there.
  (sql, at, tokens) => {
    if (sql[at] !== '"') return -1;
    const end = closingQuote(sql, at + 1, '"', true, "string");
    tokens.push({ kind: "string" });
    return end + 1;
  },
  quotedName("`"),
  questionParam,
  // @var and @@system variables reach server state.
  (sql, at, tokens) => {
    if (sql[at] === "@") throw new SqlTokenError("variables are not allowed");
    if (sql[at] !== "$" || !DIGIT.test(sql[at + 1] ?? "")) return -1;
    tokens.push({ kind: "param" });
    return digits(sql, at + 1);
  },
];

const READERS: Record<SqlDialect, Reader[]> = {
  sqlite: [blank, ...sqliteReaders, number, word, sign],
  postgres: [blank, ...postgresReaders, number, word, sign],
  mysql: [blank, ...mysqlReaders, number, word, sign],
};

export function readSql(sql: string, dialect: SqlDialect): Token[] {
  if (sql.includes("\0")) throw new SqlTokenError("bad character");
  const readers = READERS[dialect];
  const tokens: Token[] = [];
  let at = 0;
  while (at < sql.length) {
    let end = -1;
    for (const read of readers) {
      end = read(sql, at, tokens);
      if (end >= 0) break;
    }
    at = end;
  }
  return tokens;
}

export function isPunct(token: Token | undefined, value: string): boolean {
  return token?.kind === "punct" && token.value === value;
}

/** The keyword a token may be, in lower case. A quoted name never is one. */
export function wordOf(token: Token | undefined): string | null {
  return token?.kind === "word" ? asciiLower(token.value) : null;
}

/** The name a token stands for, in lower case. */
export function nameOf(token: Token | undefined): string | null {
  return token?.kind === "word" || token?.kind === "name"
    ? asciiLower(token.value)
    : null;
}
