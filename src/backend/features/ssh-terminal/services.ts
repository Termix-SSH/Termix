/**
 * The services this plugin provides and consumes.
 *
 * Provided: "sessions.live" as its "ssh" provider (live SSH sessions, for
 * session sharing; remote desktop provides the other session types) and
 * "terminal.history" (command history, for the AI assistant).
 * Consumed, optional: "tmux.sessions" (tmux-monitor). The terminal keeps
 * working without it, there is just no tmux attach.
 */

export interface LiveSessionInfo {
  id: string;
  userId: string;
  hostId: number;
  hostName: string;
  isConnected: boolean;
  createdAt: number;
  lastDetachedAt: number | null;
  tabInstanceId: string | null;
  tmuxSessionName: string | null;
  cols: number;
  rows: number;
  /** True while the session is being recorded. */
  recording: boolean;
}

export interface LiveSessionsV1 {
  getSession: (sessionId: string) => LiveSessionInfo | null;
  /** The caller's own sessions. A plugin caller only ever gets its actor's. */
  listForUser: (userId: string) => LiveSessionInfo[];
  /** Every live session on this server. Needs ssh-terminal.monitor. */
  listAll: () => Promise<LiveSessionInfo[]>;
  /**
   * Tells every guest the owner ended it, then closes the session. The
   * owner, or a caller with ssh-terminal.monitor.
   */
  ownerEndSession: (sessionId: string, reason: string) => Promise<void>;
  /**
   * Output as it arrives. Returns the unsubscribe. The owner, or a caller
   * with ssh-terminal.monitor (read only). Rejects anyone else.
   */
  subscribe: (
    sessionId: string,
    onData: (data: string) => void,
  ) => Promise<() => void>;
  /** The screen so far, for a watcher that joins late. Same rule as subscribe. */
  snapshot: (sessionId: string) => Promise<string | null>;
  /** Types into the session as its owner. False when it is not live. */
  write: (sessionId: string, data: string) => boolean;
  /** How long a detached session is kept, in minutes. */
  idleTimeoutMinutes: () => number;
}

interface CommandHistoryEntry {
  command: string;
  executedAt: string;
}

export interface TerminalHistoryV1 {
  /** The acting user's most recent commands on one host, newest first. */
  list: (hostId: number, limit?: number) => Promise<CommandHistoryEntry[]>;
}

interface TmuxSessionInfo {
  name: string;
  created: number;
  lastActivity: number;
  windows: number;
  attachedClients: number;
}

interface TmuxDetection {
  available: boolean;
  sessions: TmuxSessionInfo[];
}

/**
 * What the terminal asks of the tmux plugin. Clients are ssh2 objects. Every
 * method is async to a consumer: a service call goes through the permission
 * check and the audit line first.
 */
export interface TmuxSessionsV1 {
  detect: (client: unknown) => Promise<TmuxDetection>;
  /** Writes the attach (or new-session) command into a shell stream. */
  attachOrCreate: (
    stream: unknown,
    name?: string,
    newName?: string,
    hostId?: number,
  ) => Promise<void>;
  /** Waits for a new session to exist and returns its confirmed name. */
  waitForSession: (client: unknown, name: string) => Promise<string>;
}
