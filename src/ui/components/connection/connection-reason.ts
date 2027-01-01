import type { LogEntry } from "../../../types/connection-log.js";

export type ConnectionReasonCode =
  | "auth"
  | "passwordExpired"
  | "accountBlocked"
  | "program"
  | "ended"
  | "refused"
  | "timeout"
  | "notFound"
  | "unreachable"
  | "reset"
  | "hostKeyType"
  | "algorithms";

/** Common failures, matched in what any tool or its log says. */
const REASONS: [ConnectionReasonCode, RegExp][] = [
  [
    "auth",
    /authentication failed|authentication methods failed|permission denied/i,
  ],
  ["passwordExpired", /password has expired/i],
  ["accountBlocked", /account is locked or turned off/i],
  ["program", /could not start the program/i],
  ["ended", /server ended the session/i],
  ["refused", /ECONNREFUSED|connection refused/i],
  ["notFound", /ENOTFOUND|EAI_AGAIN|could not resolve/i],
  ["unreachable", /ENETUNREACH|EHOSTUNREACH|unreachable/i],
  ["timeout", /ETIMEDOUT|timed out/i],
  ["reset", /ECONNRESET|EPIPE|connection was reset|reset by peer/i],
  ["hostKeyType", /no matching host key format/i],
  ["algorithms", /no (?:matching|compatible) (?:key exchange|cipher|mac)/i],
];

const WAITS = new Set<ConnectionReasonCode>([
  "auth",
  "passwordExpired",
  "accountBlocked",
  "program",
  "ended",
]);

/**
 * The known failure in these texts, first text first, so every tool says it
 * the same way. Null when none matches.
 */
export function connectionReasonCode(
  texts: readonly (string | null | undefined)[],
): ConnectionReasonCode | null {
  for (const text of texts) {
    if (!text) continue;
    for (const [code, pattern] of REASONS) if (pattern.test(text)) return code;
  }
  return null;
}

/** True when the host's key is new or changed, which only a terminal asks about. */
export function needsKeyCheck(
  texts: readonly (string | null | undefined)[],
): boolean {
  return texts.some((text) =>
    /host's (?:SSH )?key (?:is not trusted yet|has changed)/i.test(text ?? ""),
  );
}

/** True when the owner shared the host without a login for this user. */
function needsLogin(texts: readonly (string | null | undefined)[]): boolean {
  return texts.some((text) =>
    /no login for this shared host/i.test(text ?? ""),
  );
}

/**
 * True when trying again gets the same answer until a person does something:
 * the login or the RemoteApp program was refused, the server ended the session
 * (a sign out), the host's key has to be checked first, or a shared host has
 * no login yet.
 */
export function waitsForPerson(error: unknown): boolean {
  const { message, connectionLogs } = (error ?? {}) as {
    message?: string;
    connectionLogs?: readonly Pick<LogEntry, "type" | "message">[];
  };
  const texts = [
    message,
    ...(connectionLogs ?? [])
      .filter((entry) => entry.type === "error")
      .map((entry) => entry.message),
  ];
  const reason = connectionReasonCode(texts);
  return (
    (reason !== null && WAITS.has(reason)) ||
    needsKeyCheck(texts) ||
    needsLogin(texts)
  );
}
