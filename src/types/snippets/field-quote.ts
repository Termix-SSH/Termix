/**
 * Puts a custom field value into a command so the shell reads it as plain
 * text. The value may come from a shared host or a source, so it is never
 * trusted. Quoting depends on where the placeholder stands.
 */
import { escapeSingleQuoted, shellQuote } from "../shell-quote.js";

type Position = "plain" | "single" | "double" | "unsafe";
type Frame = "single" | "double" | "ansi" | "comment" | "paren" | "brace";

// Reads the same in every shell, quoted or not.
const BARE = /^[A-Za-z0-9_@+=:,./-]+$/;
const WORD_BREAK = /[\s;&|()<>]/;

// Each reader takes the character at `i`, updates the stack and returns how
// many of the next characters went with it, or null when it can't be judged.

/** `$(` and `${` open inside double quotes too. */
function readExpansion(text: string, i: number, stack: Frame[]): number | null {
  const next = text[i + 1];
  if (next === "(") {
    if (text[i + 2] === "(") return null;
    stack.push("paren");
    return 1;
  }
  if (next === "{") {
    stack.push("brace");
    return 1;
  }
  // `$` right before the value would start $'...' or an expansion.
  return i === text.length - 1 ? null : 0;
}

/** A character that no quote is around. */
function readUnquoted(text: string, i: number, stack: Frame[]): number | null {
  const char = text[i];
  const next = text[i + 1];
  const top = stack[stack.length - 1];
  if (char === "'") stack.push("single");
  else if (char === '"') stack.push("double");
  else if (char === "$" && next === "'") {
    stack.push("ansi");
    return 1;
  } else if (char === "}" && top === "brace") stack.pop();
  else if (char === "(") {
    if (next === "(") return null;
    stack.push("paren");
  } else if (char === ")" && top === "paren") stack.pop();
  else if (char === "#" && (i === 0 || WORD_BREAK.test(text[i - 1]))) {
    stack.push("comment");
  } else if (char === "<" && next === "<") {
    // A here string is fine, a here document follows its own rules.
    return text[i + 2] === "<" ? 2 : null;
  }
  return 0;
}

function readChar(text: string, i: number, stack: Frame[]): number | null {
  const char = text[i];
  const top = stack[stack.length - 1];
  if (top === "single" || top === "comment") {
    if (char === (top === "single" ? "'" : "\n")) stack.pop();
    return 0;
  }
  // A backslash at the very end would escape the value's first character.
  if (char === "\\") return i === text.length - 1 ? null : 1;
  if (top === "ansi") {
    if (char === "'") stack.pop();
    return 0;
  }
  if (char === "`") return null;
  if (char === "$") {
    const taken = readExpansion(text, i, stack);
    if (taken !== 0) return taken;
  }
  if (top === "double") {
    if (char === '"') stack.pop();
    return 0;
  }
  return readUnquoted(text, i, stack);
}

/** What the shell is inside at the end of `text`. */
function positionAfter(text: string): Position {
  // A case pattern closes a bracket it never opened, which would fool this.
  if (text.includes("$(") && /\bcase\b/.test(text)) return "unsafe";
  const stack: Frame[] = [];
  for (let i = 0; i < text.length; i++) {
    const taken = readChar(text, i, stack);
    if (taken === null) return "unsafe";
    i += taken;
  }
  const top = stack[stack.length - 1];
  if (top === "brace" || top === "ansi") return "unsafe";
  if (top === "single" || top === "double") return top;
  return "plain";
}

/**
 * The text to add after `before` for `value`, or null when this spot cannot
 * be quoted safely and the placeholder should stay as written.
 */
export function quoteFieldValue(before: string, value: string): string | null {
  if (BARE.test(value)) return value;
  switch (positionAfter(before)) {
    case "plain":
      return shellQuote(value);
    case "single":
      return escapeSingleQuoted(value);
    // Close the double quotes, add the value single quoted, open them again.
    case "double":
      return `"${shellQuote(value)}"`;
    default:
      return null;
  }
}
