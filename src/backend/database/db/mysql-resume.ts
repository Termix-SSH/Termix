/**
 * MySQL can't roll back a changed table, so a migration that was cut off runs
 * again from its top. These errors mean a statement's change is there already:
 * a table, column, index or foreign key that exists, or an index or column
 * that is gone.
 */
const ALREADY_DONE_ERRNOS = new Set([1050, 1060, 1061, 1091, 1826]);

export function mysqlErrno(error: unknown): number | undefined {
  for (let e = error; e && typeof e === "object";) {
    const errno = (e as { errno?: unknown }).errno;
    if (typeof errno === "number") return errno;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

export function isAlreadyDone(error: unknown): boolean {
  const errno = mysqlErrno(error);
  if (errno !== undefined && ALREADY_DONE_ERRNOS.has(errno)) return true;
  // MariaDB says this for a foreign key that exists.
  return errno === 1005 && /errno: 121\b/.test(String((error as Error).message));
}
