import type {
  AuthQuestion,
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";

/** How long a connect may take, from the start to the login. */
export const CONNECT_TIMEOUT_MS = 120_000;

/** The session this socket drives, or null. */
export function sessionOf(
  c: Pick<TerminalConnection, "sessionManager" | "currentSessionId">,
) {
  return c.sessionManager.getSession(c.currentSessionId);
}

/**
 * Whether the socket still works on this attempt. A closed tab, a disconnect
 * and a newer attempt all end it, so check again after every await.
 */
export function isCurrent(c: TerminalConnection, a: ConnectAttempt): boolean {
  return c.attempt === a && !a.ended;
}

/** Puts a question to the person. Unanswered, it is taken back after `ms`. */
export function askQuestion(
  c: Pick<TerminalConnection, "question">,
  question: Omit<AuthQuestion, "timer">,
  ms: number,
  onTimeout: () => void,
): void {
  dropQuestion(c);
  const timer = setTimeout(() => {
    dropQuestion(c);
    onTimeout();
  }, ms);
  c.question = { ...question, timer };
}

/** Takes the open question so it can be answered once. */
export function takeQuestion(
  c: Pick<TerminalConnection, "question">,
): AuthQuestion | null {
  const question = c.question;
  if (question) clearTimeout(question.timer);
  c.question = null;
  return question;
}

function dropQuestion(c: Pick<TerminalConnection, "question">): void {
  takeQuestion(c)?.cancel?.();
}

/**
 * Ends an attempt: its timers, its question, its session and its SSH
 * connection. Safe to call again.
 */
export function endAttempt(c: TerminalConnection, a: ConnectAttempt): void {
  clearTimeout(a.connectionTimeout);
  clearTimeout(a.shellTimeout);
  if (a.ended) return;
  a.ended = true;
  if (c.attempt === a) {
    c.attempt = null;
    dropQuestion(c);
  }
  if (a.boundSessionId) {
    c.sessionManager.destroySession(a.boundSessionId);
    if (c.currentSessionId === a.boundSessionId) c.currentSessionId = null;
  }
  // Before the login there is nothing to say goodbye to, and a goodbye would
  // wait for a host that may never answer.
  if (a.loggedIn) a.conn.end();
  else a.conn.destroy();
  a.dropTransport?.();
}

/** Gives the connect time anew. It stands still while a person is asked. */
export function restartConnectTimer(
  a: ConnectAttempt,
  ms = CONNECT_TIMEOUT_MS,
) {
  clearTimeout(a.connectionTimeout);
  a.connectionTimeout = setTimeout(a.onConnectionTimeout, ms);
}

/** Ends whatever the socket drives, to disconnect or to connect anew. */
export function endConnection(c: TerminalConnection): void {
  if (c.attempt) endAttempt(c, c.attempt);
  if (c.currentSessionId) {
    c.sessionManager.destroySession(c.currentSessionId);
    c.currentSessionId = null;
  }
}

/** Tells the client why an attempt failed, then ends it. */
export function failAttempt(
  c: TerminalConnection,
  a: ConnectAttempt,
  message: { type: string } & Record<string, unknown>,
): void {
  endAttempt(c, a);
  c.ws.send(JSON.stringify(message));
}
