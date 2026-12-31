/** writeFile answers 409 when the file changed since expected was read. */
export function isSaveConflict(error: unknown): boolean {
  return (error as { status?: number } | undefined)?.status === 409;
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}
