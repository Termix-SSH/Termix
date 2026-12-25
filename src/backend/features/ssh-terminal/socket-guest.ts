import { WebSocket, type RawData } from "ws";
import { parseWsMessage } from "../shared/socket-messages.js";
import { stripTerminalQueries } from "./terminal-queries.js";
import { isMessageAllowedForParticipant } from "./session-manager.js";
import type { TerminalShared } from "./terminal-connection.js";

const GONE = "The shared session has ended";

/**
 * Someone watching a shared session. This socket never runs anything of a
 * normal terminal tab: it shows one session, and types into it only when the
 * share says so.
 */
export async function handleGuestConnection(
  s: TerminalShared,
  ws: WebSocket,
  ticket: string,
): Promise<void> {
  const visit = await s.deps.admitViewer(ticket);
  if (!visit) {
    ws.close(1008, GONE);
    return;
  }
  const { sessionId } = visit;
  const session =
    visit.protocol === "ssh" && ws.readyState === WebSocket.OPEN
      ? s.sessionManager.joinAsParticipant(
          sessionId,
          ws,
          visit.readOnly ? "read-only" : "read-write",
        )
      : null;
  if (!session) {
    visit.left();
    ws.close(1008, GONE);
    return;
  }

  let wsAlive = true;
  ws.on("pong", () => {
    wsAlive = true;
  });
  const wsPingInterval = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN || !wsAlive) {
      ws.terminate();
      return;
    }
    wsAlive = false;
    ws.ping();
  }, 30000);

  ws.on("close", () => {
    clearInterval(wsPingInterval);
    visit.left();
    s.sessionManager.removeParticipant(sessionId, ws);
    s.sshLogger.info("Viewer left a shared terminal session", {
      operation: "terminal_guest_disconnect",
      sessionId,
      shareId: visit.shareId,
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

    const live = s.sessionManager.getSession(sessionId);
    const participant = live
      ? s.sessionManager.getParticipantForWs(live, ws)
      : null;
    // Once it has left it may send nothing, or a view only guest could
    // "disconnect" and then type into the owner's shell as nobody.
    if (!participant || !isMessageAllowedForParticipant(participant, type)) {
      return;
    }

    switch (type) {
      case "input":
        if (typeof data !== "string") break;
        s.sessionManager.bufferInput(sessionId, data);
        if (live?.shellSetup?.input(data)) break;
        live?.sshStream?.write(Buffer.from(data, "utf8"));
        break;
      case "ping":
        ws.send(JSON.stringify({ type: "pong" }));
        break;
      case "disconnect":
        s.sessionManager.removeParticipant(sessionId, ws);
        ws.close(1000, "Left the session");
        break;
      default:
        break;
    }
  });

  const buffered = stripTerminalQueries(s.sessionManager.getBuffer(session));
  if (buffered) {
    ws.send(JSON.stringify({ type: "data", data: buffered, replay: true }));
  }
  ws.send(JSON.stringify({ type: "connected" }));

  visit.entered(() => {
    s.sessionManager.removeParticipant(sessionId, ws);
    ws.close(1008, GONE);
  });
}
