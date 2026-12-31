import { WebSocket } from "ws";
import type {
  TerminalSession,
  TerminalSessionManager,
} from "./session-manager.js";
import { AgentPrompts } from "./agent-prompts.js";
import type { AskToSign } from "./agent-gate.js";

/** Sockets of apps that know the prompt. */
const canAsk = new WeakSet<WebSocket>();

/** An app says so when it connects or attaches. */
export function noteAgentPrompts(ws: WebSocket, data: unknown): void {
  const known = (data as { agentPrompts?: unknown } | null)?.agentPrompts;
  if (known === true) canAsk.add(ws);
}

/** Asks whoever has the session open, and refuses when nobody can be asked. */
export function askInSession(
  sessions: TerminalSessionManager,
  findSession: () => string | null,
): AskToSign {
  return async (request, signal) => {
    const session = sessions.getSession(findSession());
    if (!session) return false;
    session.agentPrompts ??= new AgentPrompts();
    const owner = sessions.getOwnerParticipant(session);
    if (!owner || owner.ws.readyState !== WebSocket.OPEN) {
      tell(sessions, session, "nobody has this session open");
      return false;
    }
    if (!canAsk.has(owner.ws)) {
      tell(
        sessions,
        session,
        "this app can't ask you. Use the web or desktop app, or update this one",
      );
      return false;
    }
    return session.agentPrompts.ask(owner.ws, request, signal);
  };
}

/** Says why in the terminal, once for each reason. */

function tell(
  sessions: TerminalSessionManager,
  session: TerminalSession,
  why: string,
): void {
  if (session.agentPrompts!.told.has(why)) return;
  session.agentPrompts!.told.add(why);
  const data = `\r\n[Termix] The server asked to use your forwarded SSH key. Refused: ${why}.\r\n`;
  sessions.bufferOutput(session.id, data);
  sessions.broadcast(session.id, { type: "data", data });
}
