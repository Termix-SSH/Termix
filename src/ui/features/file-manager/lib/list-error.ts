/** What a failed listing means, from an ApiError or a raw axios error. */
export function readListError(error: unknown) {
  const apiError = error as {
    status?: number;
    message?: string;
    response?: {
      status?: number;
      data?: {
        needsSudo?: boolean;
        error?: string;
        sudoFailed?: boolean;
        disconnected?: boolean;
        listFailed?: boolean;
      };
    };
  };
  const data = apiError.response?.data;
  const status = apiError.status ?? apiError.response?.status;
  const message = data?.error || apiError.message || String(error);
  const lower = message.toLowerCase();
  // The host answered, but not with a listing: not a lost connection.
  // 500s from the file manager are SSH channel/session errors.
  const connectionLost =
    data?.listFailed !== true &&
    (status === 500 ||
      status === 503 ||
      data?.disconnected === true ||
      message.includes("channel open failure") ||
      message.includes("open failed") ||
      message.includes("SSH connection not established") ||
      message.includes("SSH session") ||
      lower.includes("not connected"));
  return {
    message,
    needsSudo: !!data?.needsSudo,
    sudoFailed: !!data?.sudoFailed,
    connectionLost,
    denied:
      status === 403 ||
      lower.includes("permission denied") ||
      lower.includes("eacces"),
  };
}
