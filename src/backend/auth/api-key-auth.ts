/** Signs a request in with an API key. */
import { getErrorMessage } from "../utils/error-message.js";
import { databaseLogger } from "../logging/logger.js";
import type { Response, NextFunction } from "express";
import {
  hashToken,
  isTokenHash,
  matchesTokenHash,
} from "../crypto/token-hash.js";
import { verifyPassword } from "./passwords.js";
import {
  keyScopeAllows,
  parseKeyAddresses,
  parseKeyGrant,
  parseKeyScopes,
} from "../operations/key-scopes.js";
import {
  createCurrentUserRepository,
  createCurrentApiKeyRepository,
} from "../database/repositories/factory.js";
import {
  apiKeyFailureWait,
  hit,
  recordApiKeyFailure,
  sendRateLimited,
} from "../http/rate-limit.js";
import { addressInList } from "../http/address-list.js";
import { refuseAdminAddress } from "../http/allowed-addresses.js";
import { getClientIp } from "../http/request-origin.js";
import {
  type AuthenticatedRequest,
  ADMIN_TARGET_USER_HEADER,
} from "./auth-request.js";

/**
 * Keys from before 27.1 have a bcrypt hash, which is slow on every request.
 * It is swapped for a plain one the first time the key is used.
 */
async function matchesApiKey(
  token: string,
  key: { id: string; tokenHash: string },
): Promise<boolean> {
  if (isTokenHash(key.tokenHash)) return matchesTokenHash(token, key.tokenHash);
  if (!(await verifyPassword(token, key.tokenHash))) return false;
  try {
    await createCurrentApiKeyRepository().replaceTokenHash(
      key.id,
      key.tokenHash,
      hashToken(token),
    );
  } catch (error) {
    databaseLogger.warn("Failed to update an API key hash", {
      operation: "api_key_rehash",
      keyId: key.id,
      error: getErrorMessage(error, "Unknown"),
    });
  }
  return true;
}

/** How often the last use of a key is saved, so a busy script is no write storm. */
const LAST_USED_INTERVAL_MS = 60_000;

const REFUSAL_AUDIT = { max: 1, windowMs: 10 * 60 * 1000 };

/**
 * Whether a key may be used from this address. A refusal is written to the
 * audit log once per key and address every ten minutes.
 */
export function apiKeyAddressAllowed(
  key: {
    id: string;
    name: string;
    userId: string;
    allowedAddresses: string | null;
  },
  address: string,
): boolean {
  if (!key.allowedAddresses) return true;
  if (addressInList(address, parseKeyAddresses(key.allowedAddresses))) {
    return true;
  }
  if (
    !hit(`api-key-address:${key.id}:${address}`, REFUSAL_AUDIT) &&
    !hit(`api-key-address:${key.id}`, { ...REFUSAL_AUDIT, max: 20 })
  ) {
    void import("../audit/audit-logger.js")
      .then(async ({ logAudit, getAuditUsername }) =>
        logAudit({
          userId: key.userId,
          username: await getAuditUsername(key.userId),
          action: "api_key_address_refused",
          resourceType: "api_key",
          resourceId: key.id,
          resourceName: key.name,
          ipAddress: address,
          success: false,
          errorMessage: "Address not allowed for this key",
        }),
      )
      .catch(() => {});
  }
  return false;
}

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

    let matchedKey: (typeof candidates)[0] | null = null;
    for (const candidate of candidates) {
      if (await matchesApiKey(token, candidate)) {
        matchedKey = candidate;
        break;
      }
    }

    if (!matchedKey) {
      recordApiKeyFailure(clientIp);
      res.status(401).json({ error: "Invalid API key" });
      return;
    }

    if (!apiKeyAddressAllowed(matchedKey, clientIp)) {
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

    if (await refuseAdminAddress(req, res, matchedKey.userId)) return;

    const now = Date.now();
    const lastUsed = Date.parse(matchedKey.lastUsedAt ?? "") || 0;
    if (now - lastUsed > LAST_USED_INTERVAL_MS) {
      apiKeyRepository
        .updateLastUsedAt(matchedKey.id, new Date(now).toISOString())
        .catch((err) => {
          databaseLogger.warn("Failed to update API key lastUsedAt", {
            operation: "api_key_update_last_used",
            keyId: matchedKey!.id,
            error: getErrorMessage(err, "Unknown"),
          });
        });
    }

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
