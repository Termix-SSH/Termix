import type { FeatureContext } from "../types.js";
import { getErrorMessage } from "../../utils/error-message.js";

/**
 * True for a failure that came from the host or from a check, like a
 * command's stderr or a refused SSH login. A TypeError or anything that is
 * not a plain Error is a bug in Termix.
 */
export function isHostFailure(error: unknown): boolean {
  return error instanceof Error && error.constructor === Error;
}

interface FailureResponse {
  headersSent: boolean;
  status(code: number): { json(body: unknown): unknown };
}

/**
 * Answers a failed action. What the host said comes back as a 422 with its
 * text, since people need it to fix their host. Anything else is a plain 500
 * that carries no error text.
 */
export function sendFailure(
  res: FailureResponse,
  error: unknown,
  label: string,
  extra: Record<string, unknown> = {},
): void {
  if (res.headersSent) return;
  if (isHostFailure(error)) {
    res.status(422).json({ ...extra, error: getErrorMessage(error, label) });
  } else {
    res.status(500).json({ ...extra, error: label });
  }
}

/** Logs what went wrong and answers a plain 500 with the label only. */
export function logAndFail(
  ctx: Pick<FeatureContext, "log">,
  res: FailureResponse,
  label: string,
  error: unknown,
): void {
  ctx.log.error(
    label,
    error instanceof Error ? error : new Error(String(error)),
  );
  res.status(500).json({ error: label });
}
