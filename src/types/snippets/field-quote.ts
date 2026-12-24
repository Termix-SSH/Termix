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

/** What the shell is inside at the end of `text`. */
function positionAfter(text: string): Position {
  // A case pattern closes a bracket it never opened, which would fool this.
  if (text.includes("$(") && /\bcase\b/.test(text)) return "unsafe";
  const stack: Frame[] = [];
  let dangling = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];
    const top = stack[stack.length - 1];
    dangling = false;

    if (top === "single") {
      if (char === "'") stack.pop();
      continue;
    }
    if (top === "comment") {
      if (char === "\n") stack.pop();
      continue;
    }
    if (char === "\\") {
      dangling = i === text.length - 1;
      i++;
      continue;
    }
    if (top === "ansi") {
      if (char === "'") stack.pop();
      continue;
    }
    if (char === "`") return "unsafe";
    if (char === "$") {
      if (next === "(") {
        if (text[i + 2] === "(") return "unsafe";
        stack.push("paren");
        i++;
        continue;
      }
      if (next === "{") {
        stack.push("brace");
        i++;
        continue;
      }
      // `$` right before the value would start $'...' or an expansion.
      if (i === text.length - 1) return "unsafe";
    }
    if (top === "double") {
      if (char === '"') stack.pop();
      continue;
    }
    if (char === "'") stack.push("single");
    else if (char === '"') stack.push("double");
    else if (char === "$" && next === "'") {
      stack.push("ansi");
      i++;
    } else if (char === "}" && top === "brace") stack.pop();
    else if (char === "(") {
      if (next === "(") return "unsafe";
      stack.push("paren");
    } else if (char === ")" && top === "paren") stack.pop();
    else if (char === "#" && (i === 0 || WORD_BREAK.test(text[i - 1]))) {
      stack.push("comment");
    } else if (char === "<" && next === "<") {
      // A here string is fine, a here document follows its own rules.
      if (text[i + 2] !== "<") return "unsafe";
      i += 2;
    }
  }

  if (dangling) return "unsafe";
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
