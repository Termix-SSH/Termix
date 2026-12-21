import { WebSocket, type RawData } from "ws";
import { type PluginWebSocketConnection } from "../../plugins/sdk/backend.js";
import { parseWsMessage } from "./helpers.js";
import { stripTerminalQueries } from "./terminal-queries.js";
import { isMessageAllowedForParticipant } from "./session-manager.js";
import type { SessionGuestsV1, SharedSessionRef } from "./services.js";
import type { TerminalShared } from "./terminal-connection.js";

export async function handleGuestConnection(
  s: TerminalShared,
  ws: WebSocket,
  connection: PluginWebSocketConnection,
  tokens: { shareToken?: string; roomGuestToken?: string },
): Promise<void> {
  const guests = await s.deps.getGuests();
  if (!guests) {
    ws.close(1008, "Session sharing is not available");
    return;
  }
  const resolved = await guests.resolve({
    ...tokens,
    clientIp: connection.clientIp,
  });
  if ("reason" in resolved) {
    ws.close(1008, resolved.reason);
    return;
  }
  return attachShareGuest(s, ws, resolved.share, guests);
}

export async function attachShareGuest(
  s: TerminalShared,
  ws: WebSocket,
  share: SharedSessionRef,
  guests: SessionGuestsV1,
): Promise<void> {
  const session = s.sessionManager.getSession(share.sessionId);
  if (!session || !session.isConnected) {
    ws.close(1008, "Session has ended");
    return;
  }

  const joined = s.sessionManager.joinAsParticipant(share.sessionId, ws, {
    userId: null,
    permissionLevel: share.permissionLevel,
    guestLabel: "Guest",
    shareId: share.id,
  });
  if (!joined) {
    ws.close(1008, "Session is no longer active");
    return;
  }

  guests.recordJoin(share.id).catch(() => {});

  const buffered = stripTerminalQueries(s.sessionManager.getBuffer(joined));
  if (buffered) {
    ws.send(JSON.stringify({ type: "data", data: buffered }));
  }
  ws.send(
    JSON.stringify({ type: "sessionAttached", sessionId: share.sessionId }),
  );
  ws.send(JSON.stringify({ type: "connected", message: "Joined session" }));

  const currentSessionId: string = share.sessionId;

  let wsAlive = true;
  ws.on("pong", () => {
    wsAlive = true;
  });
  const wsPingInterval = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      if (!wsAlive) {
        ws.terminate();
        return;
      }
      wsAlive = false;
      ws.ping();
    } else {
      clearInterval(wsPingInterval);
    }
  }, 30000);

  ws.on("close", () => {
    clearInterval(wsPingInterval);
    s.sessionManager.removeParticipant(currentSessionId, ws);
    s.sshLogger.info("Guest left shared terminal session", {
      operation: "terminal_guest_disconnect",
      sessionId: currentSessionId,
      shareId: share.id,
    });
  });

  ws.on("message", (msg: RawData) => {
    let type: string;
    let data: unknown;
    try {
      ({ type, data } = parseWsMessage(msg));
    } catch {
      return;
    }

    if (s.handleFlowMessage(ws, type, data)) return;

    const liveSession = s.sessionManager.getSession(currentSessionId);
    const participant = liveSession
      ? s.sessionManager.getParticipantForWs(liveSession, ws)
      : null;
    // A guest is only ever a participant. Once it has left (or was never
    // added) it may send nothing, or a read-only guest could "disconnect"
    // and then type into the owner's shell as nobody in particular.
    if (!participant || !isMessageAllowedForParticipant(participant, type)) {
      return;
    }

    switch (type) {
      case "input": {
        if (typeof data !== "string") break;
        const inputData = data;
        s.sessionManager.bufferInput(currentSessionId, inputData);
        const inputStream = liveSession?.sshStream;
        if (inputStream) {
          try {
            inputStream.write(Buffer.from(inputData, "utf8"));
          } catch {
            inputStream.write(Buffer.from(inputData, "latin1"));
          }
        }
        break;
      }
      case "ping":
        ws.send(JSON.stringify({ type: "pong" }));
        break;
      case "disconnect":
        s.sessionManager.removeParticipant(currentSessionId, ws);
        ws.close(1000, "Left the session");
        break;
      default:
        break;
    }
  });
}
