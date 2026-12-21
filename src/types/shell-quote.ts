/** Escapes a value for use inside single quotes in a POSIX shell. */
export function escapeSingleQuoted(value: string): string {
  return value.replace(/'/g, `'\\''`);
}

/** Wraps a value in single quotes for a POSIX shell. */
export function shellQuote(value: string): string {
  return `'${escapeSingleQuoted(value)}'`;
}
