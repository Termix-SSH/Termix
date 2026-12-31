import type { AgentPrompts } from "./agent-prompts.js";
import type { ShellSetup } from "./shell-setup.js";
import { type Client, type ClientChannel } from "ssh2";
import { WebSocket } from "ws";
import { type FeatureLogger } from "../shared/logger.js";
import { type LivenessCheck, type LivenessTiming } from "./liveness.js";
import type {
  recordTerminal,
  TerminalRecorder,
} from "../session-recording/terminal.js";

export const MAX_BUFFER_BYTES = 512 * 1024;

export const DEFAULT_TIMEOUT_MINUTES = 30;

export const HEALTH_CHECK_INTERVAL_MS = 60_000;

export const MAX_SESSIONS_PER_USER = 10;

// Shell output pauses while the owner has this much unsent, and resumes once
// they are back under the low mark.
export const SEND_HIGH_WATER_BYTES = 2 * 1024 * 1024;

export const SEND_LOW_WATER_BYTES = 512 * 1024;

export const SEND_DRAIN_POLL_MS = 50;

// A tab that acks what its terminal drew pauses the shell at this many
// characters not yet drawn, so a big cat can't swamp the browser. Ctrl+C only
// shows once all of them are drawn, so this stays small.
export const FLOW_HIGH_WATER_CHARS = 256 * 1024;

export const FLOW_LOW_WATER_CHARS = 128 * 1024;

// A tab that stops acking this long no longer holds the shell back.
export const FLOW_STALL_MS = 60_000;

export interface FlowState {
  unacked: number;
  lastAckAt: number;
  /** Lets a paused shell go on as soon as enough was drawn. */
  onAck?: () => void;
}

export interface SessionParticipant {
  ws: WebSocket;
  permissionLevel: "read-write" | "read-only";
  /** False for someone watching through session sharing. */
  isOwner: boolean;
  tabInstanceId?: string;
}

/** A viewer this far behind is dropped, it never slows the owner down. */
export const VIEWER_MAX_UNSENT_BYTES = 8 * 1024 * 1024;

/**
 * What a viewer may be told. Anything else, error text above all, can say
 * more about the server than the session on screen does.
 */
export const VIEWER_MESSAGE_TYPES = new Set([
  "data",
  "resized",
  "recording",
  "session_ended",
  "disconnected",
  "sessionTerminatedByOwner",
]);

export interface TerminalSession {
  id: string;
  userId: string;
  hostId: number;
  serverHostId?: number | null;
  hostName: string;
  tabInstanceId?: string;
  attachedTabInstanceId?: string;
  /** Opened by a model through an action, not by a browser tab. */
  agent: boolean;

  sshConn: Client | null;
  sshStream: ClientChannel | null;
  jumpClient: Client | null;
  /** Notices a link that dropped without closing. */
  liveness: LivenessCheck | null;

  cols: number;
  rows: number;
  isConnected: boolean;
  createdAt: number;

  participants: Map<string, SessionParticipant>;
  lastDetachedAt: number | null;
  detachTimeout: NodeJS.Timeout | null;

  outputBuffer: string[];
  /** Chunks before this index were dropped and wait for compaction. */
  outputBufferStart: number;
  outputBufferBytes: number;
  /** The last few hundred characters of output, to tell when a prompt waits. */
  outputTail: string;
  /** The host's sync id when the client sent one, for later lookups. */
  hostSyncId?: string | null;
  /** Output listeners from the sessions.live service. */
  dataListeners: Set<(data: string) => void>;
  /** Null for a session that is never recorded. */
  recorder: TerminalRecorder | null;
  /** Recording is required and could not go on. */
  refused: boolean;
  drainTimer: NodeJS.Timeout | null;
  tmuxSessionName: string | null;
  /** tmux's session_created for tmuxSessionName, when known; survives a rename. */
  tmuxSessionCreated: number | null;
  /** Setting up shell integration in the new shell, while it runs. */
  shellSetup?: ShellSetup | null;
  /** Questions about the forwarded key, once a server asked to use it. */
  agentPrompts?: AgentPrompts;
  terminatedByOwner: boolean;
  terminationReason: string | null;
}

/** Message types a non-owner participant may legally send. */
const NON_OWNER_ALLOWED_MESSAGE_TYPES = new Set([
  "input",
  "ping",
  "disconnect",
]);

/** The server side gate for what a viewer may send. The owner may send all. */
export function isMessageAllowedForParticipant(
  participant: Pick<SessionParticipant, "isOwner" | "permissionLevel"> | null,
  messageType: string,
): boolean {
  if (!participant) return false;
  if (participant.isOwner) return true;
  if (!NON_OWNER_ALLOWED_MESSAGE_TYPES.has(messageType)) return false;
  return (
    messageType !== "input" || participant.permissionLevel === "read-write"
  );
}

export interface SessionManagerDeps {
  log: FeatureLogger;
  /** Minutes a detached session is kept; read on every detach. */
  getTimeoutMinutes: () => number;
  record: typeof recordTerminal;
  /** Tests shorten the link checks. */
  livenessTiming?: LivenessTiming;
}
