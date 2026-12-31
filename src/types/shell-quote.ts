/** Escapes a value for use inside single quotes in a POSIX shell. */
export function escapeSingleQuoted(value: string): string {
  return value.replace(/'/g, `'\\''`);
}

/** Wraps a value in single quotes for a POSIX shell. */
export function shellQuote(value: string): string {
  return `'${escapeSingleQuoted(value)}'`;
}

/**
 * Wraps a value in single quotes for PowerShell, which also ends a string at
 * a curly single quote. Doubling any of them keeps it as text.
 */
export function powerShellQuote(value: string): string {
  return `'${value.replace(/['\u2018-\u201b]/g, "$&$&")}'`;
}
