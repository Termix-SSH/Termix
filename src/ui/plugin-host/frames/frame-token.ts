/**
 * Short tokens a plugin's frames use on its own routes. One per plugin,
 * shared by all its frames, renewed before it runs out. Plugins that ask in
 * the same moment (every frame on a page load) share one request.
 */

import { authApi } from "@/api/client";
import type { WebSocketConnectionTarget } from "@/api/connection-origin";
import { isElectron } from "@/lib/electron";
import { getLinkedSession } from "@/api/linked-server";
import { websocketAuthProtocols } from "@/lib/ws-auth";

interface Token {
  value: string;
  expiresAt: number;
}

const tokens = new Map<string, Token>();
const pending = new Map<string, Promise<Token>>();

/** Renew when less than this is left, so a frame never holds a dead one. */
const RENEW_BEFORE_MS = 90_000;
/** How long asks are gathered before one request goes out. */
const GATHER_MS = 25;

type Waiter = { resolve: (token: Token) => void; reject: (e: Error) => void };
let queued = new Map<string, Waiter>();
let timer: ReturnType<typeof setTimeout> | null = null;
/** Goes up when every token is dropped, so an answer on its way is not kept. */
let loginCount = 0;

function toToken(data: unknown): Token {
  const entry = data as { token?: unknown; expiresIn?: unknown } | undefined;
  if (typeof entry?.token !== "string") throw new Error("No frame token");
  const seconds = Number(entry.expiresIn) || 300;
  return { value: entry.token, expiresAt: Date.now() + seconds * 1000 };
}

async function flush(): Promise<void> {
  const batch = queued;
  const askedFor = loginCount;
  queued = new Map();
  timer = null;
  try {
    const response = await authApi.post("/plugins/frame-tokens", {
      ids: [...batch.keys()],
    });
    const found = ((response.data as { tokens?: unknown })?.tokens ??
      {}) as Record<string, unknown>;
    for (const [pluginId, waiter] of batch) {
      try {
        const token = toToken(found[pluginId]);
        if (askedFor === loginCount) tokens.set(pluginId, token);
        waiter.resolve(token);
      } catch (error) {
        waiter.reject(error as Error);
      }
    }
  } catch (error) {
    for (const waiter of batch.values()) waiter.reject(error as Error);
  }
}

export function frameToken(pluginId: string): Promise<Token> {
  const current = tokens.get(pluginId);
  if (current && current.expiresAt - Date.now() > RENEW_BEFORE_MS) {
    return Promise.resolve(current);
  }
  let request = pending.get(pluginId);
  if (!request) {
    const asked = new Promise<Token>((resolve, reject) => {
      queued.set(pluginId, { resolve, reject });
      timer ??= setTimeout(() => void flush(), GATHER_MS);
    }).finally(() => {
      if (pending.get(pluginId) === asked) pending.delete(pluginId);
    });
    request = asked;
    pending.set(pluginId, asked);
  }
  return request;
}

/**
 * The login (account and session) a Termix JWT belongs to, read without
 * verifying it. Null when it names neither.
 */
function tokenLogin(token: string): string | null {
  try {
    const part = token.split(".")[1] ?? "";
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const { userId, sessionId } = JSON.parse(json) as {
      userId?: unknown;
      sessionId?: unknown;
    };
    return typeof userId === "string" &&
      userId &&
      typeof sessionId === "string" &&
      sessionId
      ? JSON.stringify([userId, sessionId])
      : null;
  } catch {
    return null;
  }
}

/** How long the linked server may take to issue a frame's token. */
export const REMOTE_TOKEN_TIMEOUT_MS = 30_000;

interface RemoteToken {
  serverUrl: string;
  token: string;
  expiresAt: number;
  /** The linked login the token was issued to. */
  login: string;
}

const remoteTokens = new Map<string, RemoteToken>();

/**
 * remoteFrameToken, kept while the link and its login stay the same and the
 * token has time left. fresh asks again, after the server refused one.
 */
export async function cachedRemoteFrameToken(
  pluginId: string,
  fresh = false,
): Promise<RemoteToken | null> {
  const current = remoteTokens.get(pluginId);
  if (current && !fresh) {
    const linked = await getLinkedSession();
    if (
      linked &&
      linked.serverUrl === current.serverUrl &&
      tokenLogin(linked.token) === current.login &&
      current.expiresAt - Date.now() > RENEW_BEFORE_MS
    ) {
      return current;
    }
  }
  remoteTokens.delete(pluginId);
  const next = await remoteFrameToken(pluginId);
  if (next) remoteTokens.set(pluginId, next);
  return next;
}

/**
 * A short token the server this desktop is linked to issued for one plugin,
 * never the desktop's own session there. Null when this desktop is not
 * linked, the server has no token for the plugin, or it took too long.
 */
async function remoteFrameToken(pluginId: string): Promise<RemoteToken | null> {
  if (!isElectron()) return null;
  // One read of the link for both the URL and the token, so a link that
  // changes meanwhile can't pair one server's URL with another's token.
  const linked = await getLinkedSession();
  if (!linked) return null;
  // A server that stalls, before answering or while sending the body, must
  // not keep the frame waiting: the same limit as other remote requests.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REMOTE_TOKEN_TIMEOUT_MS);
  const stalled = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () =>
      reject(new Error("The linked server did not answer in time")),
    );
  });
  try {
    const response = await Promise.race([
      fetch(`${linked.serverUrl}/plugins/frame-tokens`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Electron-App": "true",
          Authorization: `Bearer ${linked.token}`,
        },
        body: JSON.stringify({ ids: [pluginId] }),
        // The linked session alone decides who asks, never a cookie.
        credentials: "omit",
        signal: controller.signal,
      }),
      stalled,
    ]);
    if (!response.ok) return null;
    const data = (await Promise.race([response.json(), stalled])) as {
      tokens?: Record<string, unknown>;
    } | null;
    const token = toToken(data?.tokens?.[pluginId]);
    // Electron main sends this request's own session as its jwt cookie, not
    // a login it remembers for that server (linked-server.cjs ownLoginFor),
    // so the server issues the token to the linked session. Should anything else still choose the login, a
    // token for another account or session never reaches the frame.
    const login = tokenLogin(linked.token);
    if (!login || tokenLogin(token.value) !== login) return null;
    return {
      serverUrl: linked.serverUrl,
      token: token.value,
      expiresAt: token.expiresAt,
      login,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A frame's socket on the server this desktop is linked to, for a host whose
 * connection origin is "remote". Null when there is no token for it.
 */
export async function remoteFrameSocket(
  pluginId: string,
  path: string,
): Promise<WebSocketConnectionTarget | null> {
  const remote = await remoteFrameToken(pluginId);
  if (!remote) return null;
  const route = `/plugin-ws/${pluginId}${path.startsWith("/") ? path : `/${path}`}`;
  return {
    url: `${remote.serverUrl.replace(/^http/, "ws")}${route}`,
    protocols: websocketAuthProtocols(remote.token),
  };
}

/** Forgets a plugin's token, on disable and logout. */
export function dropFrameToken(pluginId?: string): void {
  if (pluginId) {
    tokens.delete(pluginId);
    remoteTokens.delete(pluginId);
  } else {
    loginCount++;
    tokens.clear();
    pending.clear();
    remoteTokens.clear();
  }
}
