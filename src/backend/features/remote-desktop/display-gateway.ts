import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { ShareVisit } from "../session-sharing/visits.js";
import {
  SHARE_TICKET_SETTING,
  type GuacamoleToken,
  type GuacamoleTokenService,
} from "./token-service.js";
import type { EngineMode } from "./engine/index.js";

type Upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => void;
type TokenUpgrade = (
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  token: GuacamoleToken,
  visit: ShareVisit | null,
) => void;

/**
 * Whether a display token goes to the built-in engine. A join goes wherever
 * its session lives; a host with its own guacd address keeps using guacd.
 */
export function usesBuiltinEngine(
  token: GuacamoleToken,
  mode: EngineMode,
  isBuiltinSession: (id: string) => boolean,
): boolean {
  const join = token.connection.join;
  if (join) return isBuiltinSession(join);
  // guacd has no RustDesk, so it always runs here.
  if (token.connection.type === "rustdesk" || token.connection.builtin) {
    return true;
  }
  return (
    mode === "builtin" &&
    !token.connection.guacdHost &&
    !token.connection.guacdPort
  );
}

/**
 * The /display upgrade. The route is public, so the token is the only
 * credential: anything forged, edited, expired or already used is refused
 * before either engine sees it.
 */
export function createDisplayGateway(deps: {
  tokens: GuacamoleTokenService;
  mode: () => EngineMode;
  builtin: {
    has: (id: string) => boolean;
    handleUpgrade: TokenUpgrade;
  };
  guacd: { handleUpgrade: TokenUpgrade };
  /** Trades a shared session's ticket for a place in it. */
  admitViewer: (ticket: string) => Promise<ShareVisit | null>;
}): Upgrade {
  const refuse = (socket: Duplex) => {
    try {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    } catch {
      // The peer may already be gone.
    }
    socket.destroy();
  };

  const pass = (
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    token: GuacamoleToken,
    visit: ShareVisit | null,
  ) => {
    const engine = usesBuiltinEngine(token, deps.mode(), (id) =>
      deps.builtin.has(id),
    )
      ? deps.builtin
      : deps.guacd;
    engine.handleUpgrade(request, socket, head, token, visit);
  };

  const admit = async (token: GuacamoleToken, ticket: unknown) => {
    if (typeof ticket !== "string") return null;
    const visit = await deps.admitViewer(ticket);
    if (visit?.sessionId === token.connection.join) return visit;
    visit?.left();
    return null;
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
    if (!join || !(SHARE_TICKET_SETTING in settings)) {
      pass(request, socket, head, token, null);
      return;
    }
    // Nothing else listens until the upgrade goes on.
    const ignore = () => {};
    socket.on("error", ignore);
    admit(token, settings[SHARE_TICKET_SETTING])
      .then((visit) => {
        if (!visit) {
          refuse(socket);
          return;
        }
        socket.off("error", ignore);
        pass(request, socket, head, token, visit);
      })
      .catch(() => refuse(socket));
  };
}
