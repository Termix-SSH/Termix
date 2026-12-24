type ApiErrorShape = { response?: { data?: { error?: unknown } } };

/** What the server gave as the reason for a refused request. */
export function serverMessage(error: unknown): string | undefined {
  const message = (error as ApiErrorShape | undefined)?.response?.data?.error;
  return typeof message === "string" && message ? message : undefined;
}

/**
 * The error's own text. Some libraries throw plain text, which is the message.
 * Anything else carries none and gives the fallback, so nobody ever sees
 * "[object Object]".
 */
export function getErrorMessage(
  error: unknown,
  fallback = "Unknown error",
): string {
  const message = error instanceof Error ? error.message : error;
  return typeof message === "string" && message ? message : fallback;
}

/** The server's reason, else the fallback. For text the user reads. */
export function apiErrorMessage(error: unknown, fallback: string): string {
  return serverMessage(error) ?? fallback;
}

/** The server's reason, else the error's own text, else the fallback. */
export function anyErrorMessage(error: unknown, fallback?: string): string {
  return serverMessage(error) ?? getErrorMessage(error, fallback);
}
