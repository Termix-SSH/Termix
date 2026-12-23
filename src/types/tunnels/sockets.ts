/** Unix socket ends of a tunnel, shared by the backend and the form. */

/** The longest path a Unix socket address holds on Linux (macOS takes less). */
export const MAX_SOCKET_PATH = 107;

/** A trimmed path, or undefined when the end is a port. */
export function socketOf(value: unknown): string | undefined {
  const text = typeof value === "string" ? value.trim() : "";
  return text || undefined;
}

/** An absolute path a socket can live at. */
export function isSocketPath(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return (
    value.startsWith("/") &&
    value.length > 1 &&
    !value.endsWith("/") &&
    new TextEncoder().encode(value).length <= MAX_SOCKET_PATH &&
    !/[\0\r\n]/.test(value)
  );
}
