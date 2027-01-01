import type { LogEntry } from "@/types/connection-log";
import {
  canOpenHostEditor,
  type Editable,
} from "@/hosts/editor/host-permissions";

export type ConnectionStatus =
  "connecting" | "connected" | "error" | "disconnected";

export type ConnectionStageName =
  "resolving" | "waking" | "connecting" | "signingIn" | "opening";

/** Each tool logs its own stage names; these are the ones the screen knows. */
const STAGES: Record<string, ConnectionStageName> = {
  dns: "resolving",
  wake: "waking",
  tcp: "connecting",
  proxy: "connecting",
  jump: "connecting",
  "jump-host": "connecting",
  "jump-forward": "connecting",
  handshake: "connecting",
  connection: "connecting",
  guac_token: "connecting",
  docker_connecting: "connecting",
  stats_connecting: "connecting",
  auth: "signingIn",
  connected: "opening",
  validation: "opening",
  guac_connecting: "opening",
  guac_handshake: "opening",
  guac_ready: "opening",
};

/** Where the connection is now, from the newest log line that says. */
export function connectionStage(
  logs: readonly LogEntry[] | undefined,
): ConnectionStageName | null {
  for (let i = (logs?.length ?? 0) - 1; i >= 0; i--) {
    const stage = STAGES[logs![i].stage];
    if (stage) return stage;
  }
  return null;
}

const PREFIXES = [
  /^failed to connect to ssh:\s*/i,
  /^ssh connection failed:\s*/i,
  /^connection (?:error|failed):\s*/i,
  /^ssh error:\s*/i,
  /^error:\s*/i,
];

/** One reason text for every tool: no "Connection error:" style prefixes. */
export function connectionReason(text: string | null | undefined): string {
  let reason = (text ?? "").trim();
  for (let changed = true; changed;) {
    changed = false;
    for (const prefix of PREFIXES) {
      const next = reason.replace(prefix, "");
      if (next !== reason) {
        reason = next.trim();
        changed = true;
      }
    }
  }
  return reason ? reason[0].toUpperCase() + reason.slice(1) : "";
}

export type ConnectionReasonCode =
  | "auth"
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
  ["refused", /ECONNREFUSED|connection refused/i],
  ["notFound", /ENOTFOUND|EAI_AGAIN|could not resolve/i],
  ["unreachable", /ENETUNREACH|EHOSTUNREACH|unreachable/i],
  ["timeout", /ETIMEDOUT|timed out/i],
  ["reset", /ECONNRESET|EPIPE|connection was reset|reset by peer/i],
  ["hostKeyType", /no matching host key format/i],
  ["algorithms", /no (?:matching|compatible) (?:key exchange|cipher|mac)/i],
];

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

/** True when the host refused the login, from an error and the log it carries. */
export function signInRefused(error: unknown): boolean {
  const { message, connectionLogs } = (error ?? {}) as {
    message?: string;
    connectionLogs?: readonly Pick<LogEntry, "type" | "message">[];
  };
  const logged = (connectionLogs ?? [])
    .filter((entry) => entry.type === "error")
    .map((entry) => entry.message);
  return connectionReasonCode([message, ...logged]) === "auth";
}

/** True when the host's key is new or changed, which only a terminal asks about. */
export function needsKeyCheck(
  texts: readonly (string | null | undefined)[],
): boolean {
  return texts.some((text) =>
    /host's (?:SSH )?key (?:is not trusted yet|has changed)/i.test(text ?? ""),
  );
}

/** user@host:port, the line under the host name. */
export function connectionTarget(host: {
  ip?: string | null;
  username?: string | null;
  port?: number | string | null;
}): string | undefined {
  if (!host.ip) return undefined;
  const user = host.username ? `${host.username}@` : "";
  const port = host.port ? `:${host.port}` : "";
  return `${user}${host.ip}${port}`;
}

/**
 * Opens the host editor from a connection screen. Only saved hosts have one,
 * so a quick connect host gets no button, and neither does a host shared
 * without the right to edit it.
 */
export function editHostAction(
  shell: { editHost?: (hostId: number) => void } | null | undefined,
  host: (Editable & { id: string | number }) | null | undefined,
): (() => void) | undefined {
  const edit = shell?.editHost;
  if (!edit || !host || !/^[1-9]\d*$/.test(String(host.id))) return undefined;
  if (!canOpenHostEditor(host)) return undefined;
  const id = Number(host.id);
  return Number.isSafeInteger(id) ? () => edit(id) : undefined;
}
