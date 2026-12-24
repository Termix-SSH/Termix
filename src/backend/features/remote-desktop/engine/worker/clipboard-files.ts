/** Files on the clipboard, as both sides list them. Names are never trusted. */
export interface ClipboardFile {
  /** Folders and name, split by slashes. Never absolute, never "..". */
  path: string;
  /** Null when the server did not say. */
  size: number | null;
  /** Milliseconds since 1970, 0 when not known. */
  modified: number;
  directory: boolean;
}

export const CLIPBOARD_FILE_LIMITS = {
  count: 500,
  /** All files of one copy together. */
  bytes: 4 * 1024 ** 3,
  /** Folders deep, and characters in one name. */
  depth: 16,
  name: 120,
  /** Windows takes 259 characters for the whole path. */
  path: 240,
} as const;

const DEVICE_NAME =
  /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i;
// Characters Windows refuses, control codes and marks that flip text around.
const BAD_CHARACTERS =
  /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069<>:"|?*]/g;

function cleanName(name: string): string {
  let clean = name.replace(BAD_CHARACTERS, "_").replace(/(?<![. ])[. ]+$/, "");
  if (clean.length > CLIPBOARD_FILE_LIMITS.name) {
    const dot = clean.lastIndexOf(".");
    const ending = dot > 0 && clean.length - dot <= 12 ? clean.slice(dot) : "";
    clean = clean.slice(0, CLIPBOARD_FILE_LIMITS.name - ending.length) + ending;
  }
  return DEVICE_NAME.test(clean.split(".")[0].trim()) ? `_${clean}` : clean;
}

/** A path that stays below the folder it is saved in, or null. */
export function cleanPath(path: string): string | null {
  const parts = path
    .split(/[/\\]/)
    .map((part) => part.trim())
    .filter((part) => part !== "" && part !== "." && part !== "..")
    .map(cleanName)
    .filter((part) => part !== "");
  if (parts.length === 0 || parts.length > CLIPBOARD_FILE_LIMITS.depth) {
    return null;
  }
  const joined = parts.join("/");
  return joined.length > CLIPBOARD_FILE_LIMITS.path ? null : joined;
}

/**
 * The files worth offering, or a reason there are none. The index in the
 * answer is not the index in the list, so each keeps its own.
 */
export function checkFiles(
  files: unknown,
): { files: (ClipboardFile & { index: number })[] } | { refused: string } {
  if (!Array.isArray(files) || files.length === 0) return { files: [] };
  if (files.length > CLIPBOARD_FILE_LIMITS.count) return { refused: "count" };
  const seen = new Set<string>();
  const checked: (ClipboardFile & { index: number })[] = [];
  let bytes = 0;
  for (const [index, raw] of files.entries()) {
    const file = (raw ?? {}) as Record<string, unknown>;
    const path = typeof file.path === "string" ? cleanPath(file.path) : null;
    if (!path) continue;
    const directory = file.directory === true;
    const size =
      typeof file.size === "number" && Number.isSafeInteger(file.size)
        ? Math.max(0, file.size)
        : null;
    bytes += size ?? 0;
    const unique = uniquePath(path, seen);
    seen.add(unique.toLowerCase());
    checked.push({
      index,
      path: unique,
      size: directory ? 0 : size,
      modified:
        typeof file.modified === "number" && file.modified > 0
          ? Math.floor(file.modified)
          : 0,
      directory,
    });
  }
  if (bytes > CLIPBOARD_FILE_LIMITS.bytes) return { refused: "size" };
  return { files: checked };
}

function uniquePath(path: string, seen: Set<string>): string {
  if (!seen.has(path.toLowerCase())) return path;
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  const cut = dot > slash + 1 ? dot : path.length;
  for (let n = 2; ; n++) {
    const next = `${path.slice(0, cut)} (${n})${path.slice(cut)}`;
    if (!seen.has(next.toLowerCase())) return next;
  }
}
