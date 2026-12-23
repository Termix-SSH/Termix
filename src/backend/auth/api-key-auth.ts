/** Signs a request in with an API key. */
import { getErrorMessage } from "../utils/error-message.js";
import { databaseLogger } from "../logging/logger.js";
import type { Response, NextFunction } from "express";
import bcrypt from "bcryptjs";
import { cachedApiKeyMatch, rememberApiKeyMatch } from "./api-key-cache.js";
import {
  keyScopeAllows,
  parseKeyGrant,
  parseKeyScopes,
} from "../operations/key-scopes.js";
import {
  createCurrentUserRepository,
  createCurrentApiKeyRepository,
} from "../database/repositories/factory.js";
import {
  apiKeyFailureWait,
  recordApiKeyFailure,
  sendRateLimited,
} from "../http/rate-limit.js";
import { getClientIp } from "../http/request-origin.js";
import {
  type AuthenticatedRequest,
  ADMIN_TARGET_USER_HEADER,
} from "./auth-request.js";

export async function handleApiKeyAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
  token: string,
  requireAdmin = false,
): Promise<void> {
  if (req.headers[ADMIN_TARGET_USER_HEADER]) {
    res.status(403).json({
      error: "Impersonation is not allowed with API key authentication",
      code: "IMPERSONATION_NOT_ALLOWED",
    });
    return;
  }
  const clientIp = getClientIp(req);
  const wait = apiKeyFailureWait(clientIp);
  if (wait) {
    sendRateLimited(res, wait);
    return;
  }
  try {
    const tokenPrefix = token.substring(0, 12);
    const apiKeyRepository = createCurrentApiKeyRepository();

    const candidates =
      await apiKeyRepository.listActiveByTokenPrefix(tokenPrefix);

    if (candidates.length === 0) {
      recordApiKeyFailure(clientIp);
      res.status(401).json({ error: "Invalid API key" });
      return;
    }

    let matchedKey: (typeof candidates)[0] | null = cachedApiKeyMatch(
      token,
      candidates,
    );
    if (!matchedKey) {
      for (const candidate of candidates) {
        if (await bcrypt.compare(token, candidate.tokenHash)) {
          matchedKey = candidate;
          rememberApiKeyMatch(token, candidate);
          break;
        }
      }
    }

    if (!matchedKey) {
      recordApiKeyFailure(clientIp);
      res.status(401).json({ error: "Invalid API key" });
      return;
    }

    if (matchedKey.expiresAt && new Date(matchedKey.expiresAt) < new Date()) {
      res.status(401).json({ error: "API key has expired" });
      return;
    }

    const keyOwner = await createCurrentUserRepository().findById(
      matchedKey.userId,
    );
    if (!keyOwner || keyOwner.disabledAt) {
      res.status(403).json({
        error: "This account is turned off",
        code: "ACCOUNT_DISABLED",
      });
      return;
    }
    if (requireAdmin && !keyOwner.isAdmin) {
      res.status(403).json({ error: "Admin access required" });
      return;
    }

    apiKeyRepository
      .updateLastUsedAt(matchedKey.id, new Date().toISOString())
      .then(() => {})
      .catch((err) => {
        databaseLogger.warn("Failed to update API key lastUsedAt", {
          operation: "api_key_update_last_used",
          keyId: matchedKey!.id,
          error: getErrorMessage(err, "Unknown"),
        });
      });

    const scopes = parseKeyScopes(matchedKey.scopes);
    if (!keyScopeAllows(scopes, req.method, req.originalUrl ?? "")) {
      res.status(403).json({
        error: "This API key may not use this route",
        code: "API_KEY_SCOPE",
      });
      return;
    }

    req.userId = matchedKey.userId;
    req.apiKeyId = matchedKey.id;
    req.apiKeyScopes = scopes;
    req.apiKeyGrant = parseKeyGrant(matchedKey);
    next();
  } catch (error) {
    databaseLogger.error("API key authentication failed", error, {
      operation: "api_key_auth_failed",
    });
    res.status(500).json({ error: "API key authentication failed" });
  }
}
