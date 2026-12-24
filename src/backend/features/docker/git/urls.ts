// What a user may type for a Git stack. Only https and ssh get through, and
// nothing that git or ssh could read as an option or a remote helper.

export class GitInputError extends Error {
  status = 400;
}

export interface RepoUrl {
  /** What git is given. */
  url: string;
  protocol: "https" | "ssh";
  /** Host name without port or brackets. */
  hostname: string;
  /** Host with its port, as in the URL. */
  host: string;
}

const MAX_URL = 2000;
const HOST_RE = /^([A-Za-z0-9_][A-Za-z0-9._-]*|\[[0-9A-Fa-f:.]+\])$/;
const USER_RE = /^[A-Za-z0-9._][A-Za-z0-9._-]*$/;
/** user@host:path, the short ssh form. */
const SCP_RE =
  /^([A-Za-z0-9._][A-Za-z0-9._-]*)@([A-Za-z0-9][A-Za-z0-9.-]*):([A-Za-z0-9._~/][A-Za-z0-9._~/+-]*)$/;

const BAD_URL = "Use an https or ssh repository URL";

const UNSAFE_CHARS = /[\s\\\u0000-\u001f\u007f]/;

export function parseRepoUrl(raw: unknown): RepoUrl {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (
    !value ||
    value.length > MAX_URL ||
    value.startsWith("-") ||
    UNSAFE_CHARS.test(value) ||
    // ext::sh -c ... and other remote helpers.
    /^[A-Za-z0-9+.-]*::/.test(value)
  ) {
    throw new GitInputError(BAD_URL);
  }

  const scp = value.includes("://") ? null : SCP_RE.exec(value);
  if (scp) {
    return {
      url: value,
      protocol: "ssh",
      hostname: scp[2].toLowerCase(),
      host: scp[2].toLowerCase(),
    };
  }

  const scheme = /^(https|ssh):\/\//i.exec(value)?.[1]?.toLowerCase();
  if (scheme !== "https" && scheme !== "ssh") throw new GitInputError(BAD_URL);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new GitInputError(BAD_URL);
  }
  if (!HOST_RE.test(parsed.hostname) || parsed.pathname.length < 2) {
    throw new GitInputError(BAD_URL);
  }
  if (parsed.password || (scheme === "https" && parsed.username)) {
    throw new GitInputError(
      "Leave the password out of the URL and pick a credential",
    );
  }
  if (parsed.username && !USER_RE.test(parsed.username)) {
    throw new GitInputError(BAD_URL);
  }
  if (parsed.search || parsed.hash) throw new GitInputError(BAD_URL);
  return {
    url: parsed.href,
    protocol: scheme,
    hostname: parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase(),
    host: parsed.host.toLowerCase(),
  };
}

/** A branch name, or null for the repository's default branch. */
export function parseBranch(raw: unknown): string | null {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return null;
  const parts = value.split("/");
  if (
    value.length > 250 ||
    !/^[A-Za-z0-9._/+-]+$/.test(value) ||
    value.startsWith("-") ||
    value.includes("..") ||
    parts.some(
      (part) =>
        !part ||
        part.startsWith(".") ||
        part.endsWith(".") ||
        part.endsWith(".lock"),
    )
  ) {
    throw new GitInputError("That branch name is not allowed");
  }
  return value;
}

const BAD_PATH = "The compose path must be a .yml or .yaml file in the repo";

/** The compose file's path in the repository, or null to look for one. */
export function parseComposePath(raw: unknown): string | null {
  const value =
    typeof raw === "string" ? raw.trim().replace(/^(\.\/)+/, "") : "";
  if (!value) return null;
  const parts = value.split("/");
  if (
    value.length > 255 ||
    !/^[A-Za-z0-9._ /-]+$/.test(value) ||
    !/\.ya?ml$/i.test(value) ||
    parts.some((part) => !isSafeName(part) || part.startsWith("-"))
  ) {
    throw new GitInputError(BAD_PATH);
  }
  return value;
}

/** One path segment from a repository that is safe to create. */
export function isSafeName(part: string): boolean {
  return (
    part !== "" &&
    part !== "." &&
    part !== ".." &&
    part.toLowerCase() !== ".git" &&
    !/[\\/\u0000]/.test(part)
  );
}

export function isSafePath(path: string): boolean {
  return path.split("/").every(isSafeName);
}
