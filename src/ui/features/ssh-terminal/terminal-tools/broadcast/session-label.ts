import type { TerminalSessionInfo } from "../../session-registry";
export function sessionLabel(session: TerminalSessionInfo): string {
  return session.label || session.hostName || session.ip || session.id;
}
