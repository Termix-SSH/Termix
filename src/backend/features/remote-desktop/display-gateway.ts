import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { ShareVisit } from "../session-sharing/visits.js";
import {
  SHARE_TICKET_SETTING,
  type GuacamoleToken,
  type GuacamoleTokenService,
  type TokenLogin,
} from "./token-service.js";

type Upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => void;
type TokenUpgrade = (
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  token: GuacamoleToken,
  visit: ShareVisit | null,
) => void;

/**
 * The /display upgrade. The route is public, so the token is the only
 * credential: anything forged, edited, expired or already used is refused
 * before the engine sees it.
 */
export function createDisplayGateway(deps: {
  tokens: GuacamoleTokenService;
  engine: { handleUpgrade: TokenUpgrade };
  /** Trades a shared session's ticket for a place in it. */
  admitViewer: (ticket: string) => Promise<ShareVisit | null>;
  /** Ends the display with the login it was made for. False when that is over. */
  tieToLogin: (
    login: TokenLogin,
    request: IncomingMessage,
    socket: Duplex,
  ) => Promise<boolean>;
  /** The host may have been unshared since the token was made. */
  mayConnect: (userId: string, hostId: number) => Promise<boolean>;
}): Upgrade {
  const refuse = (socket: Duplex) => {
    try {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    } catch {
      // The peer may already be gone.
    }
    socket.destroy();
  };

  const admit = async (token: GuacamoleToken) => {
    const ticket = token.connection.settings[SHARE_TICKET_SETTING];
    if (typeof ticket !== "string") return null;
    const visit = await deps.admitViewer(ticket);
    if (visit?.sessionId === token.connection.join) return visit;
    visit?.left();
    return null;
  };

  const stillAllowed = async (
    { login, termixMeta: host }: GuacamoleToken,
    request: IncomingMessage,
    socket: Duplex,
  ) => {
    if (host && !(await deps.mayConnect(host.ownerUserId, host.hostId))) {
      return false;
    }
    return !login || deps.tieToLogin(login, request, socket);
  };

  return (request, socket, head) => {
    const raw = new URL(
      request.url ?? "/",
      "http://localhost",
    ).searchParams.get("token");
    const token = raw ? deps.tokens.consumeToken(raw) : null;
    if (!token) {
      refuse(socket);
      return;
    }
    const { join, settings } = token.connection;
    const shared = !!join && SHARE_TICKET_SETTING in settings;
    if (!shared && !token.login && !token.termixMeta) {
      deps.engine.handleUpgrade(request, socket, head, token, null);
      return;
    }
    // Nothing else listens until the upgrade goes on.
    const ignore = () => {};
    socket.on("error", ignore);
    const enter = async () => {
      const visit = shared ? await admit(token) : null;
      const allowed = shared
        ? visit !== null
        : await stillAllowed(token, request, socket);
      if (!allowed) {
        refuse(socket);
        return;
      }
      socket.off("error", ignore);
      deps.engine.handleUpgrade(request, socket, head, token, visit);
    };
    enter().catch(() => refuse(socket));
  };
}
