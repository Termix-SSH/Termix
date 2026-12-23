/** What core reads from a request to sign it in, and what it sets on it. */
import type { Request } from "express";
import { type ApiKeyGrant } from "../operations/key-scopes.js";
import { isCookieOriginAllowed } from "./ws-auth.js";

export interface JWTPayload {
  userId: string;
  sessionId?: string;
  pendingTOTP?: boolean;
  /**
   * Set on a short-lived token with one use: "ws" is a socket ticket, which
   * only a socket upgrade takes, and "plugin-frame" works only on the routes
   * and sockets of the plugin named in pluginId.
   */
  purpose?: "ws" | "plugin-frame";
  /** The plugin a "plugin-frame" token is for. */
  pluginId?: string;
  /**
   * A plugin minted the session. Read from the session row on verify, never
   * from the token, so a refreshed token stays marked.
   */
  pluginSession?: boolean;
  /** sessions.restriction, read from the row on verify. */
  restriction?: string | null;
  /** On a socket ticket an API key asked for: the socket lives as long as the key. */
  apiKeyId?: string;
  dataKeyWrap?: WrappedDataKey;
  iat?: number;
  exp?: number;
}

export interface WrappedDataKey {
  version: "v1";
  iv: string;
  tag: string;
  data: string;
}

export interface AuthenticatedRequest extends Request {
  userId?: string;
  sessionId?: string;
  apiKeyId?: string;
  apiKeyScopes?: string[] | null;
  apiKeyGrant?: ApiKeyGrant;
  pendingTOTP?: boolean;
  dataKey?: Buffer;
  actingAdminUserId?: string;
  sessionRestriction?: string | null;
  /** Authenticated with a plugin frame token. */
  frameToken?: boolean;
}

export interface RequestWithHeaders extends Request {
  headers: Request["headers"] & {
    "x-forwarded-proto"?: string;
  };
}

export const ADMIN_TARGET_USER_HEADER = "x-admin-target-user";

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Query parameter carrying a plugin-frame token on nested iframe navigations. */
export const FRAME_TOKEN_QUERY_PARAM = "_frameToken";

export function readQueryParam(req: Request, name: string): string | undefined {
  const fromQuery = (req.query as Record<string, unknown> | undefined)?.[name];
  if (typeof fromQuery === "string" && fromQuery) return fromQuery;
  if (typeof req.url === "string" && req.url.includes(name)) {
    try {
      const parsed = new URL(req.url, "http://localhost");
      const value = parsed.searchParams.get(name);
      if (value) return value;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function stripQueryParam(rawUrl: string, param: string): string {
  const queryIndex = rawUrl.indexOf("?");
  if (queryIndex === -1) return rawUrl;
  const pathPart = rawUrl.slice(0, queryIndex);
  const hashIndex = rawUrl.indexOf("#", queryIndex);
  const queryPart =
    hashIndex === -1
      ? rawUrl.slice(queryIndex + 1)
      : rawUrl.slice(queryIndex + 1, hashIndex);
  const hashPart = hashIndex === -1 ? "" : rawUrl.slice(hashIndex);
  const params = new URLSearchParams(queryPart);
  if (!params.has(param)) return rawUrl;
  params.delete(param);
  const remaining = params.toString();
  return `${pathPart}${remaining ? `?${remaining}` : ""}${hashPart}`;
}

/**
 * The browser sends the login cookie from sibling subdomains and other ports
 * of the same host too, so a change made with the cookie must come from a
 * page on this server. A Bearer token sent along still counts.
 */
export function requestToken(req: Request): {
  token?: string;
  refused: boolean;
} {
  const authHeader = req.headers["authorization"];
  const bearer = authHeader?.startsWith("Bearer ")
    ? authHeader.split(" ")[1]
    : undefined;
  const cookie = req.cookies?.jwt as string | undefined;
  if (cookie && UNSAFE_METHODS.has(req.method) && !isCookieOriginAllowed(req)) {
    return bearer ? { token: bearer, refused: false } : { refused: true };
  }
  return { token: cookie || bearer, refused: false };
}
