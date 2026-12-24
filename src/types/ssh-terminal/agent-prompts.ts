/** A server asks to sign with a key forwarded to it. */
export interface AgentSignRequest {
  fingerprint: string;
  /** The key's comment, when the agent told it. */
  keyName: string | null;
  purpose:
    | {
        kind: "login";
        username: string;
        /** The key of the server it signs in to, on newer OpenSSH. */
        hostKey?: string;
      }
    /** ssh-keygen -Y sign, like "git" for a signed commit. */
    | { kind: "data"; namespace: string }
    | { kind: "unknown" };
}

/** Sent as `agent_sign_request`; `agent_sign_done` with the id closes it. */
export interface AgentSignQuestion extends AgentSignRequest {
  id: string;
  /** Refused by itself after this many seconds. */
  seconds: number;
}

/** The answer in `agent_sign_answer`. */
export type AgentSignAnswer = "once" | "session" | "refuse";
