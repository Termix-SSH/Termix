/**
 * Asks a signed in person to prove again that it is them, before something a
 * borrowed session must not be able to do, such as a backup of every password.
 */

import type { Request, Response } from "express";
import type { AuthenticatedRequest } from "../../types/index.js";
import {
  createCurrentSessionRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import { isEmbeddedBackend } from "../http/embedded-host.js";
import { hit } from "../http/rate-limit.js";
import { evaluateSecondFactors } from "./login-pipeline.js";
import { verifyPassword } from "./passwords.js";
import { sessionStepUpAt } from "./step-up.js";

const MINUTE = 60 * 1000;
const STEP_UP_LASTS = 5 * MINUTE;
const SIGN_IN_LASTS = 10 * MINUTE;
const PASSWORD_TRIES = { max: 10, windowMs: 15 * MINUTE };

function refuse(
  res: Response,
  status: number,
  code: string,
  error: string,
): false {
  res.status(status).json({ error, code });
  return false;
}

async function signedInAt(sessionId: string | undefined): Promise<number> {
  if (!sessionId) return 0;
  const session = await createCurrentSessionRepository().findById(sessionId);
  const time = Date.parse(session?.createdAt ?? "");
  return Number.isNaN(time) ? 0 : time;
}

/**
 * True when it is them. Otherwise the answer is already sent, with a code that
 * says what is missing: STEP_UP_REQUIRED, PASSWORD_REQUIRED, WRONG_PASSWORD or
 * SIGN_IN_AGAIN. The password is `currentPassword` in the body.
 */
export async function passesFreshCheck(
  req: Request,
  res: Response,
): Promise<boolean> {
  const { userId, sessionId, apiKeyId } = req as AuthenticatedRequest & {
    apiKeyId?: string;
  };
  const user =
    userId && !apiKeyId
      ? await createCurrentUserRepository().findById(userId)
      : null;
  if (!user) {
    return refuse(res, 403, "SESSION_REQUIRED", "Sign in to do this");
  }

  const { required } = await evaluateSecondFactors(user.id);
  if (required.length > 0) {
    const at = sessionStepUpAt(user.id, sessionId);
    if (at !== null && Date.now() - at < STEP_UP_LASTS) return true;
    return refuse(
      res,
      403,
      "STEP_UP_REQUIRED",
      "Confirm with your second factor first",
    );
  }

  if (user.passwordHash) {
    const password = (req.body as { currentPassword?: unknown })
      ?.currentPassword;
    if (typeof password !== "string" || !password) {
      return refuse(res, 403, "PASSWORD_REQUIRED", "Enter your password");
    }
    const wait = hit(`fresh-check:${user.id}`, PASSWORD_TRIES);
    if (wait) {
      res.setHeader("Retry-After", String(wait));
      res.status(429).json({
        error: "Too many requests. Try again later.",
        retryAfter: wait,
      });
      return false;
    }
    if (await verifyPassword(password, user.passwordHash)) return true;
    return refuse(res, 403, "WRONG_PASSWORD", "Incorrect password");
  }

  // The desktop app's own account has nothing to type.
  if (isEmbeddedBackend()) return true;
  if (Date.now() - (await signedInAt(sessionId)) < SIGN_IN_LASTS) return true;
  return refuse(
    res,
    403,
    "SIGN_IN_AGAIN",
    "Sign out and in again, then try once more",
  );
}
