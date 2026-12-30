import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { AuthManager } from "../../auth/auth-manager.js";
import { bindSocket, sessionIsOpen } from "../../auth/socket-sessions.js";
import { getClientIp } from "../../http/request-origin.js";
import {
  getActor,
  getActorSessionId,
  getActorTrail,
} from "../../plugins/actor.js";
import type { TokenLogin } from "./token-service.js";

/** The sign in, or the API key, a token is being made for right now. */
export function currentLogin(): TokenLogin | undefined {
  const userId = getActor();
  const sessionId = getActorSessionId();
  const { apiKeyId } = getActorTrail();
  if (!userId || (!sessionId && !apiKeyId)) return undefined;
  return { userId, ...(sessionId ? { sessionId } : { apiKeyId }) };
}

/** The session a login stands on now, or null when it was ended. */
async function openSession(login: TokenLogin) {
  const { userId, sessionId, apiKeyId } = login;
  if (sessionId) {
    return (await sessionIsOpen(sessionId, userId)) ? { sessionId } : null;
  }
  if (!apiKeyId) return null;
  // A key has no session of its own, so its sockets get one made for them.
  const auth = AuthManager.getInstance();
  const ticket = await auth.issueApiKeySocketTicket(userId, apiKeyId);
  const made = await auth.verifyJWTToken(ticket, { allowSocketTicket: true });
  return made?.sessionId ? { sessionId: made.sessionId, apiKeyId } : null;
}

/**
 * Ties a display to the login its token was made with: it doesn't open after
 * a sign out, and closes with one. False when the login is over.
 */
export async function tieToLogin(
  login: TokenLogin,
  request: IncomingMessage,
  socket: Duplex & { bytesRead?: number },
): Promise<boolean> {
  const session = await openSession(login);
  if (!session) return false;
  if (socket.destroyed) return true;
  const bound = bindSocket({
    ...session,
    userId: login.userId,
    address: getClientIp(request),
    close: () => socket.destroy(),
    bytesRead: () => socket.bytesRead ?? 0,
  });
  socket.once("close", () => bound.unbind());
  return true;
}
