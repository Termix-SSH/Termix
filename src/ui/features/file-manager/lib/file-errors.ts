type ServerError = {
  message?: string;
  isFileNotFound?: boolean;
  response?: {
    status?: number;
    data?: { error?: string; fileNotFound?: boolean };
  };
};

const MISSING = [
  "File not found",
  "No such file or directory",
  "cannot access",
  "not found",
  "Resource not found",
];

/** Whether the line to the host dropped, rather than the request failing. */
export function isConnectionError(error: unknown): boolean {
  const message = (error as ServerError | undefined)?.message;
  return !!(
    message?.includes("connection") || message?.includes("established")
  );
}

/** The server's own words for what went wrong, if it sent any. */
export function serverMessage(error: unknown): string | undefined {
  const failed = error as ServerError | undefined;
  return failed?.response?.data?.error || failed?.message;
}

export function isMissingFile(error: unknown): boolean {
  const failed = error as ServerError;
  const message = serverMessage(error) ?? "";
  return !!(
    failed.isFileNotFound ||
    failed.response?.data?.fileNotFound ||
    failed.response?.status === 404 ||
    MISSING.some((words) => message.includes(words))
  );
}
