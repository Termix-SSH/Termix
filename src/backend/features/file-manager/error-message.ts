interface FailureResponse {
  headersSent: boolean;
  status(code: number): { json(body: unknown): unknown };
}

/**
 * Answers a failed remote file action. The remote's "no such file" and
 * "permission denied" become 404 and 403, a full disk 422; anything else is a plain 500 that
 * carries no error text.
 */
export function sendRemoteFailure(
  res: FailureResponse,
  label: string,
  error?: unknown,
): void {
  if (res.headersSent) return;
  const code = (error as { code?: unknown } | undefined)?.code;
  if (code === 2 || code === "ENOENT") {
    res.status(404).json({ error: `${label}: No such file` });
  } else if (code === 3 || code === "EACCES" || code === "EPERM") {
    res.status(403).json({ error: `${label}: Permission denied` });
  } else if (code === "ENOSPC") {
    res.status(422).json({
      error: `${label}: No space left on the host`,
      code: "no_space",
    });
  } else {
    res.status(500).json({ error: label });
  }
}
