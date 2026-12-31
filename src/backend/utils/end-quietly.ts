/** Ends a connection or stream that may already be gone. */
export function endQuietly(
  connection: { end(): unknown } | null | undefined,
): void {
  try {
    connection?.end();
  } catch {
    // already closed
  }
}
