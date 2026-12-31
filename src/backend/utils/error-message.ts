/**
 * A message for people from whatever was thrown. Some libraries throw plain
 * text, which is the message. Anything else carries none and gives the
 * fallback, so nobody ever sees "[object Object]".
 */
export function getErrorMessage(
  error: unknown,
  fallback = "Unknown error",
): string {
  const message = error instanceof Error ? error.message : error;
  return typeof message === "string" && message ? message : fallback;
}
