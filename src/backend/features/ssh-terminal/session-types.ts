import { type Client, type ClientChannel } from "ssh2";
import { WebSocket } from "ws";
import type { TerminalLogger } from "./helpers.js";
import { type LivenessCheck, type LivenessTiming } from "./liveness.js";
import type { RecordingSink, RecordingsWriterV1 } from "./services.js";

export const MAX_BUFFER_BYTES = 512 * 1024;

export const DEFAULT_TIMEOUT_MINUTES = 30;

export const HEALTH_CHECK_INTERVAL_MS = 60_000;

export const MAX_SESSIONS_PER_USER = 10;

// Coalesces recording writes: a chatty SSH stream can emit dozens of "data"
// events per second, and appending to disk on every single one saturates the
// libuv threadpool (default size 4), starving unrelated fs/DNS/crypto work
// and stalling the WS ping/pong health check enough to look like connection
// drops. Batch pending lines and flush on a short trailing edge instead.
export const RECORDING_FLUSH_INTERVAL_MS = 300;

// Shell output pauses while any viewer has this much unsent, and resumes once
// every viewer is back under the low mark.
export const SEND_HIGH_WATER_BYTES = 2 * 1024 * 1024;

export const SEND_LOW_WATER_BYTES = 512 * 1024;

export const SEND_DRAIN_POLL_MS = 50;

// A tab that acks what its terminal drew pauses the shell at this many
// characters not yet drawn, so a big cat can't swamp the browser.
export const FLOW_HIGH_WATER_CHARS = 1024 * 1024;

export const FLOW_LOW_WATER_CHARS = 256 * 1024;

// A tab that stops acking this long no longer holds the shell back.
export const FLOW_STALL_MS = 60_000;

export interface FlowState {
  unacked: number;
  lastAckAt: number;
}

export interface SessionParticipant {
  ws: WebSocket;
  userId: string | null; // null for anonymous link guests
  permissionLevel: "read-write" | "read-only";
  isOwner: boolean;
  displayName?: string;
  guestLabel?: string;
  tabInstanceId?: string;
  joinedViaShareId?: string;
}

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
  /** Resolves once the recordings service answered; null when off. */
  recordingSink: Promise<RecordingSink | null> | null;
  /** True once the recordings service started a recording. */
  recording: boolean;
  recordingHeader: string | null;
  recordingBytes: number;
  recordingWriteChain: Promise<void>;
  recordingPersistChain: Promise<void>;
  pendingRecordingData: string;
  recordingFlushTimer: NodeJS.Timeout | null;
  drainTimer: NodeJS.Timeout | null;
  tmuxSessionName: string | null;
  /** tmux's session_created for tmuxSessionName, when known; survives a rename. */
  tmuxSessionCreated: number | null;
  sessionLoggingEnabled: boolean;
  sessionStartedAt: number;
  lastPersistedBytes: number;
  terminatedByOwner: boolean;
  terminationReason: string | null;
}

/** Message types a non-owner participant may legally send. */
export const NON_OWNER_ALLOWED_MESSAGE_TYPES = new Set([
  "input",
  "ping",
  "disconnect",
]);

/**
 * Server-side gate for whether a participant may send a given WS message
 * type. The owner may send anything; non-owners are limited to input (if
 * read-write), ping, and disconnect. Pure function so read-only enforcement
 * is unit-testable without a real WebSocketServer.
 */
export function isMessageAllowedForParticipant(
  participant: Pick<SessionParticipant, "isOwner" | "permissionLevel"> | null,
  messageType: string,
): boolean {
  if (!participant || participant.isOwner) return true;
  if (!NON_OWNER_ALLOWED_MESSAGE_TYPES.has(messageType)) return false;
  if (messageType === "input" && participant.permissionLevel === "read-only") {
    return false;
  }
  return true;
}

export interface SessionManagerDeps {
  log: TerminalLogger;
  /** Minutes a detached session is kept; read on every detach. */
  getTimeoutMinutes: () => number;
  /** The recordings.writer service, when a plugin provides it. */
  getRecordings: () => Promise<RecordingsWriterV1 | null>;
  /** Tests shorten the link checks. */
  livenessTiming?: LivenessTiming;
}
