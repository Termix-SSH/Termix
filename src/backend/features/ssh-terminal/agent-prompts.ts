import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import type {
  AgentSignAnswer,
  AgentSignQuestion,
  AgentSignRequest,
} from "../../../types/ssh-terminal/agent-prompts.js";
import type { AskToSign } from "./agent-gate.js";
import type { TerminalSessionManager } from "./session-manager.js";
import type { TerminalSession } from "./session-types.js";

const ANSWER_WITHIN_S = 60;
const MAX_WAITING = 5;

/** Sockets of apps that know the prompt. */
const canAsk = new WeakSet<WebSocket>();

/** An app says so when it connects or attaches. */
export function noteAgentPrompts(ws: WebSocket, data: unknown): void {
  const known = (data as { agentPrompts?: unknown } | null)?.agentPrompts;
  if (known === true) canAsk.add(ws);
}

interface Waiting {
  ws: WebSocket;
  fingerprint: string;
  settle: (answer: AgentSignAnswer) => void;
}

/** The questions one session has open, and the keys allowed for all of it. */
export class AgentPrompts {
  private readonly waiting = new Map<string, Waiting>();
  private readonly allowed = new Set<string>();
  /** Notes already written to the terminal. */
  readonly told = new Set<string>();

  constructor(private readonly seconds = ANSWER_WITHIN_S) {}

  ask(
    ws: WebSocket,
    request: AgentSignRequest,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (this.allowed.has(request.fingerprint)) return Promise.resolve(true);
    if (signal.aborted || this.waiting.size >= MAX_WAITING)
      return Promise.resolve(false);

    const id = randomUUID();
    return new Promise((resolve) => {
      const settle = (answer: AgentSignAnswer) => {
        if (!this.waiting.delete(id)) return;
        clearTimeout(timer);
        signal.removeEventListener("abort", refuse);
        send(ws, { type: "agent_sign_done", data: { id } });
        if (answer !== "session") return resolve(answer === "once");
        this.allowed.add(request.fingerprint);
        resolve(true);
        for (const other of [...this.waiting.values()])
          if (other.fingerprint === request.fingerprint) other.settle("once");
      };
      const refuse = () => settle("refuse");
      const timer = setTimeout(refuse, this.seconds * 1000);
      signal.addEventListener("abort", refuse);
      this.waiting.set(id, {
        ws,
        fingerprint: request.fingerprint,
        settle,
      });
      const question: AgentSignQuestion = {
        ...request,
        id,
        seconds: this.seconds,
      };
      send(ws, { type: "agent_sign_request", data: question });
    });
  }

  /** Only the tab that was asked may answer. */
  answer(ws: WebSocket, data: unknown): void {
    const { id, answer } = (data ?? {}) as { id?: unknown; answer?: unknown };
    const question = typeof id === "string" ? this.waiting.get(id) : undefined;
    if (!question || question.ws !== ws) return;
    question.settle(
      answer === "once" || answer === "session" ? answer : "refuse",
    );
  }

  /** The tab went away, so nobody is there to say yes. */
  refuseAll(): void {
    for (const question of [...this.waiting.values()])
      question.settle("refuse");
  }
}

function send(ws: WebSocket, message: object): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(message));
  } catch {
    // Closing; the detach refuses it.
  }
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
