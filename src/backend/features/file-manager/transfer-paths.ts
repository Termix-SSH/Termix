import { trimEnd } from "./trim.js";
import { isWindowsSftpPath } from "../shared/sftp-paths.js";

export type TransferPlatform = "windows" | "unix";

export function inferPlatformFromPath(path: string): TransferPlatform | null {
  if (isWindowsSftpPath(path)) return "windows";
  if (path.startsWith("/") && !/^\/[A-Za-z]:/.test(path.replace(/\\/g, "/"))) {
    return "unix";
  }
  return null;
}

/** On Unix a backslash is just a character in a name. */
function withSlashes(path: string): string {
  return path.startsWith("/") && !/^\/[A-Za-z]:/.test(path)
    ? path
    : path.replace(/\\/g, "/");
}

export function normalizeSftpPath(path: string): string {
  const normalized = trimEnd(withSlashes(path));
  if (!normalized) return path.startsWith("/") ? "/" : ".";
  return normalized.replace(/([^:])\/+/g, "$1/");
}

export function basename(path: string): string {
  const normalized = trimEnd(withSlashes(path));
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return normalized;
  return normalized.substring(idx + 1) || normalized;
}

export function dirname(path: string): string {
  const normalized = trimEnd(withSlashes(path));
  if (!normalized) return normalized;

  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return normalized;

  const parent = normalized.substring(0, idx);
  if (!parent) return "/";
  if (/^\/[A-Za-z]:$/.test(parent) || /^[A-Za-z]:$/.test(parent)) {
    return parent;
  }
  return parent || "/";
}

interface PathSegments {
  /** Drive root prefix, e.g. `/C:` or `C:`; empty for Unix absolute paths. */
  root: string;
  /** Path segments below the root (may be empty). */
  segments: string[];
}

export function splitPathSegments(path: string): PathSegments {
  const normalized = normalizeSftpPath(path);

  const posixDrive = normalized.match(/^(\/[A-Za-z]:)(?:\/(.*))?$/);
  if (posixDrive) {
    return {
      root: posixDrive[1],
      segments: (posixDrive[2] ?? "").split("/").filter(Boolean),
    };
  }

  const drive = normalized.match(/^([A-Za-z]:)(?:\/(.*))?$/);
  if (drive) {
    return {
      root: drive[1],
      segments: (drive[2] ?? "").split("/").filter(Boolean),
    };
  }

  if (normalized.startsWith("/")) {
    return {
      root: "/",
      segments: normalized.split("/").filter(Boolean),
    };
  }

  return {
    root: "",
    segments: normalized.split("/").filter(Boolean),
  };
}

export function buildPathFromSegments(
  root: string,
  segments: string[],
  count: number,
): string {
  const slice = segments.slice(0, count);
  if (/^\/[A-Za-z]:$/.test(root)) {
    return slice.length ? `${root}/${slice.join("/")}` : root;
  }
  if (/^[A-Za-z]:$/.test(root)) {
    return slice.length ? `${root}/${slice.join("/")}` : root;
  }
  if (root === "/") {
    return slice.length ? `/${slice.join("/")}` : "/";
  }
  if (root === "") {
    return slice.join("/");
  }
  return slice.length ? `${root}/${slice.join("/")}` : root;
}

/** True when `path` is `folder` or below it. */
export function isAtOrBelow(path: string, folder: string): boolean {
  const at = normalizeSftpPath(path);
  const base = normalizeSftpPath(folder);
  return at === base || at.startsWith(base === "/" ? "/" : `${base}/`);
}
