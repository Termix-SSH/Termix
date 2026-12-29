import type { Request, Response } from "express";
import type { LoginMethod } from "./registry.js";
import { isTrustedProxyAuthEnabled } from "./trusted-proxy-auth.js";
import { isExternalTokenCallback } from "./external-login-callback.js";
import {
  redirectWithLoginError,
  sendLoginError,
  respondWithRedirectLogin,
} from "./login-pipeline.js";
import type { VerifiedIdentity } from "./types.js";

/**
 * Trusted proxy login and external methods don't mix: the proxy already
 * decided who the user is.
 */
export function refusedByTrustedProxy(
  method: LoginMethod,
  res: Response,
): boolean {
  if (!method.external || !isTrustedProxyAuthEnabled()) return false;
  res.status(409).json({
    error:
      "External login is disabled while trusted proxy authentication is enabled",
  });
  return true;
}

/**
 * A redirect method's callback, for core's route and for a plugin's own
 * public route through ctx.auth.completeRedirectLogin.
 */
export async function handleRedirectCallback(
  method: LoginMethod,
  req: Request,
  res: Response,
): Promise<void> {
  if (refusedByTrustedProxy(method, res)) return;
  if (!method.callback) {
    res.status(400).json({ error: "Not a redirect login method" });
    return;
  }
  let identity: VerifiedIdentity;
  try {
    identity = await method.callback(req as never);
  } catch (error) {
    const returnTo = (error as { returnTo?: string }).returnTo;
    if (returnTo) return redirectWithLoginError(res, returnTo, error);
    sendLoginError(res, error);
    return;
  }
  await respondWithRedirectLogin(
    req,
    res,
    identity,
    { methodId: method.id, rememberMe: !!identity.rememberMe },
    isExternalTokenCallback,
  );
}
