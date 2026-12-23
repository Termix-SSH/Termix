/**
 * Ignore patterns for folder sync, one per line and close to a .gitignore:
 * `*` and `?` stay inside a name, `**` crosses folders, a slash at the end
 * means folders only and a slash before that anchors to the top. Upper and
 * lower case are the same, because the two sides may not agree on it.
 */

/** Termix's own part files, and its trash in a home folder. */
const OWN_FILES = /(\.termix-(part|replaced)|(^|\/)\.termix-trash)$/;

export const MAX_IGNORE_PATTERNS = 200;
export const MAX_IGNORE_LENGTH = 300;

export type Ignores = (path: string, folder: boolean) => boolean;

/**
 * Matches a list of items against a pattern where one item stands for any
 * number of them. Going back only to the last such item keeps it quick for
 * any pattern, which matters because a server runs these too.
 */
function matches<T>(
  pattern: ArrayLike<T>,
  items: ArrayLike<T>,
  isAny: (item: T) => boolean,
  fits: (pattern: T, item: T) => boolean,
): boolean {
  let p = 0;
  let i = 0;
  let any = -1;
  let from = 0;
  while (i < items.length) {
    if (p < pattern.length && isAny(pattern[p])) {
      any = p++;
      from = i;
    } else if (p < pattern.length && fits(pattern[p], items[i])) {
      p++;
      i++;
    } else if (any >= 0) {
      p = any + 1;
      i = ++from;
    } else return false;
  }
  while (p < pattern.length && isAny(pattern[p])) p++;
  return p === pattern.length;
}

const nameFits = (pattern: string[], name: string[]) =>
  matches(
    pattern,
    name,
    (char) => char === "*",
    (char, other) => char === "?" || char === other,
  );

const ANY_FOLDERS = ["**"];
const letters = (text: string) => [...text.normalize("NFC").toLowerCase()];

/** The lines that say something. Comments and empty lines do not. */
export function ignoreLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

/** The first line that can't be used, or null. */
export function badIgnoreLine(lines: string[]): string | null {
  return (
    lines.find(
      (line) =>
        line.startsWith("!") ||
        line.length > MAX_IGNORE_LENGTH ||
        line.replaceAll("/", "") === "",
    ) ??
    lines[MAX_IGNORE_PATTERNS] ??
    null
  );
}

/** Says for a path below the root, with "/" between folders, if it is ignored. */
export function ignoreRules(lines: string[]): Ignores {
  const rules = lines.map((line) => {
    const foldersOnly = line.endsWith("/");
    const body = line.replace(/\/+$/, "");
    const parts = body.split("/").filter(Boolean);
    if (!body.includes("/")) parts.unshift("**");
    // "a/**" is what is in a, not a itself.
    if (parts.length > 1 && parts.at(-1) === "**") parts.push("*");
    return {
      foldersOnly,
      parts: parts.map((part) => (part === "**" ? ANY_FOLDERS : letters(part))),
    };
  });
  return (path, folder) => {
    if (OWN_FILES.test(path)) return true;
    const names = path.split("/").map(letters);
    return rules.some(
      ({ foldersOnly, parts }) =>
        (folder || !foldersOnly) &&
        matches(parts, names, (part) => part === ANY_FOLDERS, nameFits),
    );
  };
}
