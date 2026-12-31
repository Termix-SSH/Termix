/** Filters and names sent to a directory. */

/** Escapes a value for an LDAP filter (RFC 4515). */
export function escapeFilterValue(value: string): string {
  return value.replace(
    /[\\*()\x00]/g,
    (c) => `\\${c.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );
}

export const DEFAULT_GROUP_FILTER = "(member={{dn}})";

/** Puts escaped values into a filter's {{name}} placeholders. */
export function fillFilter(
  template: string,
  values: Record<string, string>,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? escapeFilterValue(values[name]) : match,
  );
}

/** The user filter with a wildcard, to see whether it finds anyone at all. */
export function anyUserFilter(template: string): string {
  return template.replace(/\{\{username\}\}/g, () => "*");
}

/**
 * The name failed tries are counted under. Directories ignore case, accents,
 * hidden characters and repeated spaces, so spellings that reach the same
 * user share one count.
 */
export function rateLimitName(username: string): string {
  const folded = username
    .normalize("NFKD")
    .replace(/[\p{C}\p{M}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return folded || username;
}
