/**
 * Checks a theme's CSS before core serves it.
 *
 * A theme is colors and styles only, so its file may hold nothing but rules
 * whose every selector starts with the theme's own class (`.nord`,
 * `:root.nord`, `html.nord ...`), optionally inside @media or @supports.
 * Anything that could load from elsewhere or run code is refused: @import,
 * url() to another host, other at-rules, expression() and javascript:.
 */

const ALLOWED_BLOCK_AT_RULES = new Set(["media", "supports"]);

type PartKind = "comment" | "string" | "url" | "name" | "other";

/** One piece of the CSS, cut where the browser cuts it. */
interface Part {
  kind: PartKind;
  start: number;
  end: number;
  /** With escapes decoded, without quotes or the url() around it. */
  value: string;
  /** False when it runs to the end of the line or file. */
  closed: boolean;
}

function readComment(css: string, start: number): Part {
  const close = css.indexOf("*/", start + 2);
  const end = close < 0 ? css.length : close + 2;
  return { kind: "comment", start, end, value: "", closed: close >= 0 };
}

/** A line break ends a string, unless a backslash is before it. */
function readString(css: string, start: number): Part {
  const quote = css[start];
  let value = "";
  let i = start + 1;
  while (i < css.length && css[i] !== quote && !isNewline(css[i])) {
    const [decoded, next] = readChar(css, i);
    value += decoded;
    i = next;
  }
  const closed = css[i] === quote;
  return { kind: "string", start, end: closed ? i + 1 : i, value, closed };
}

/** A name, or a whole url() when its address has no quotes. */
function readName(css: string, start: number): Part {
  let value = "";
  let i = start;
  while (i < css.length && (isNameChar(css[i]) || css[i] === "\\")) {
    const [decoded, next] = readChar(css, i);
    value += decoded;
    i = next;
  }
  if (value.toLowerCase() === "url" && css[i] === "(") {
    const bare = readBareUrl(css, i + 1);
    if (bare) {
      const closed = bare.end < css.length;
      const end = closed ? bare.end + 1 : css.length;
      return { kind: "url", start, end, value: bare.value, closed };
    }
  }
  return { kind: "name", start, end: i, value, closed: true };
}

function readParts(css: string): Part[] {
  const parts: Part[] = [];
  let i = 0;
  while (i < css.length) {
    const ch = css[i];
    let part: Part;
    if (ch === "/" && css[i + 1] === "*") part = readComment(css, i);
    else if (ch === '"' || ch === "'") part = readString(css, i);
    else if (isNameChar(ch) || ch === "\\") part = readName(css, i);
    else
      part = { kind: "other", start: i, end: i + 1, value: ch, closed: true };
    parts.push(part);
    i = part.end;
  }
  return parts;
}

/**
 * The CSS at the same length with comments blanked. In `bare` everything in
 * strings, addresses and escapes is a plain "_" too, so a bracket, comma or
 * semicolon left in it is one the browser acts on.
 */
function outline(css: string, parts: Part[]): { text: string; bare: string } {
  let text = "";
  let bare = "";
  for (const part of parts) {
    const raw = css.slice(part.start, part.end);
    if (part.kind === "comment") {
      text += " ".repeat(raw.length);
      bare += " ".repeat(raw.length);
      continue;
    }
    text += raw;
    const plain =
      part.kind === "other" || (part.kind === "name" && !raw.includes("\\"));
    bare += plain ? raw : "_".repeat(raw.length);
  }
  return { text, bare };
}

/** Splits on commas that are not inside parentheses or brackets. */
function splitSelectors(text: string, bare: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < bare.length; i += 1) {
    const ch = bare[i];
    if (ch === "(" || ch === "[") depth += 1;
    if (ch === ")" || ch === "]") depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim());
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Index of the brace closing the one at `open`. */
function matchingBrace(bare: string, open: number): number {
  let depth = 0;
  for (let i = open; i < bare.length; i += 1) {
    if (bare[i] === "{") depth += 1;
    else if (bare[i] === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// Where a theme file is served, to resolve its relative urls the way the
// browser does. Only paths under the plugin's own assets are allowed.
const THEME_BASE = "https://theme.invalid/plugin-assets/p/_themes/t.css";
const PLUGIN_ROOT = "/plugin-assets/p/";
const LOADING_FUNCTIONS = new Set(["image-set", "-webkit-image-set", "src"]);
const DATA_TYPES = /^data:(image\/|font\/|application\/(x-)?font-)/i;

function checkTarget(raw: string, errors: string[]): void {
  const target = raw.trim();
  if (/^data:/i.test(target)) {
    if (!DATA_TYPES.test(target)) {
      errors.push(`url(${target}) is not an image or font`);
    }
    return;
  }
  let url: URL;
  try {
    url = new URL(target, THEME_BASE);
  } catch {
    errors.push(`url(${target}) is not a valid address`);
    return;
  }
  if (
    url.origin !== new URL(THEME_BASE).origin ||
    !url.pathname.startsWith(PLUGIN_ROOT)
  ) {
    errors.push(`url(${target}) points outside the plugin`);
  }
}

function isHex(ch: string | undefined): boolean {
  return !!ch && /[0-9a-f]/i.test(ch);
}

/** Reads one escape after a backslash at `i`; returns the char and next index. */
function readEscape(css: string, i: number): [string, number] {
  let j = i + 1;
  if (isHex(css[j])) {
    let hex = "";
    while (hex.length < 6 && isHex(css[j])) hex += css[j++];
    if (/[ \t\n\r\f]/.test(css[j] ?? "")) j += 1;
    const code = parseInt(hex, 16);
    const valid =
      code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
    return [valid ? String.fromCodePoint(code) : "�", j];
  }
  return [css[j] ?? "", j + 1];
}

function isNewline(ch: string): boolean {
  return ch === "\n" || ch === "\r" || ch === "\f";
}

/** The character at `i`, decoded when it is an escape, and the next index. */
function readChar(css: string, i: number): [string, number] {
  return css[i] === "\\" ? readEscape(css, i) : [css[i], i + 1];
}

function isNameChar(ch: string): boolean {
  return /[\w-]/.test(ch) || ch.charCodeAt(0) > 0x7f;
}

/** What an unquoted url( holds, up to its bracket. Null when it is quoted. */
function readBareUrl(
  css: string,
  from: number,
): { value: string; end: number } | null {
  let k = from;
  while (/\s/.test(css[k] ?? "")) k += 1;
  if (css[k] === '"' || css[k] === "'") return null;
  let value = "";
  while (k < css.length && css[k] !== ")") {
    const [decoded, next] = readChar(css, k);
    value += decoded;
    k = next;
  }
  return { value, end: Math.min(k, css.length) };
}

function checkName(value: string, errors: string[]): void {
  const name = value.toLowerCase();
  if (name === "expression") {
    errors.push("expression() is not allowed in a theme");
  }
  if (name === "-moz-binding" || name === "behavior") {
    errors.push("Script bindings are not allowed in a theme");
  }
  if (name.includes("javascript")) {
    errors.push("javascript: is not allowed in a theme");
  }
}

/**
 * Checks every address the CSS can load, with escapes decoded the way the
 * browser decodes them: url() tokens, url("...") and strings inside
 * image-set() or src(). Also catches escaped names like expr\65ssion.
 */
function checkUrls(css: string, parts: Part[], errors: string[]): void {
  const stack: string[] = [];
  let last: Part | undefined;
  for (const part of parts) {
    if (!part.closed) {
      errors.push(
        part.kind === "comment"
          ? "A comment is missing its end"
          : part.kind === "url"
            ? "A url() is missing its closing bracket"
            : `The text ${css.slice(part.start, part.end).slice(0, 40)} is missing its closing quote`,
      );
    }
    if (part.kind === "name") checkName(part.value, errors);
    else if (part.kind === "url") checkTarget(part.value, errors);
    else if (part.kind === "string") {
      const inside = stack.at(-1);
      if (inside === "url" || (inside && LOADING_FUNCTIONS.has(inside))) {
        checkTarget(part.value, errors);
      }
    } else if (part.value === "(") {
      stack.push(last?.kind === "name" ? last.value.toLowerCase() : "");
    } else if (part.value === ")") stack.pop();
    last = part;
  }
}

function checkRules(
  css: string,
  bare: string,
  scope: RegExp,
  themeId: string,
  errors: string[],
): void {
  let index = 0;
  while (index < bare.length) {
    const rest = css.slice(index);
    if (rest.trim() === "") return;
    const open = bare.indexOf("{", index);
    const semicolon = bare.indexOf(";", index);
    if (semicolon !== -1 && (open === -1 || semicolon < open)) {
      const statement = css.slice(index, semicolon).trim();
      errors.push(
        statement.startsWith("@")
          ? `${statement.split(/\s/)[0]} is not allowed in a theme`
          : `Unexpected "${statement}" outside a rule`,
      );
      index = semicolon + 1;
      continue;
    }
    if (open === -1) {
      errors.push(`Unexpected "${rest.trim()}" at the end`);
      return;
    }
    const close = matchingBrace(bare, open);
    if (close === -1) {
      errors.push("A rule is missing its closing brace");
      return;
    }
    const prelude = css.slice(index, open).trim();
    const body = bare.slice(open + 1, close);

    if (prelude.startsWith("@")) {
      const name = prelude.slice(1).split(/[\s(]/)[0].toLowerCase();
      if (ALLOWED_BLOCK_AT_RULES.has(name)) {
        const inner = css.slice(open + 1, close);
        checkRules(inner, body, scope, themeId, errors);
      } else {
        errors.push(`@${name} is not allowed in a theme`);
      }
    } else {
      const selectors = splitSelectors(
        css.slice(index, open),
        bare.slice(index, open),
      );
      for (const selector of selectors) {
        if (!scope.test(selector)) {
          errors.push(
            `Selector "${selector}" must start with .${themeId}, :root.${themeId} or html.${themeId}`,
          );
        }
      }
      if (body.includes("{")) {
        errors.push(`Nested rules are not allowed in "${prelude}"`);
      }
    }
    index = close + 1;
  }
}

/** Every problem with a theme's CSS, empty when it is safe to serve. */
export function validateThemeCss(css: string, themeId: string): string[] {
  const errors: string[] = [];
  const parts = readParts(css);
  const { text: clean, bare } = outline(css, parts);
  if (/@import\b/i.test(clean))
    errors.push("@import is not allowed in a theme");
  if (/expression\s*\(/i.test(clean))
    errors.push("expression() is not allowed in a theme");
  if (/javascript:/i.test(clean))
    errors.push("javascript: is not allowed in a theme");
  if (/-moz-binding|behavior\s*:/i.test(clean))
    errors.push("Script bindings are not allowed in a theme");
  checkUrls(css, parts, errors);
  const id = escapeRegExp(themeId);
  const scope = new RegExp(`^(?::root|html)?\\.${id}(?![\\w-])`);
  checkRules(clean, bare, scope, themeId, errors);
  return [...new Set(errors)];
}
