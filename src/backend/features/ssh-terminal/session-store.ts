import { type ClientChannel } from "ssh2";
import { WebSocket } from "ws";
import { type FeatureLogger } from "../shared/logger.js";
import { type LivenessTiming } from "./liveness.js";
import { countSessions } from "../../metrics/registry.js";
import { recordingMessage } from "../session-recording/terminal.js";
import {
  MAX_BUFFER_BYTES,
  DEFAULT_TIMEOUT_MINUTES,
  HEALTH_CHECK_INTERVAL_MS,
  SEND_HIGH_WATER_BYTES,
  SEND_LOW_WATER_BYTES,
  SEND_DRAIN_POLL_MS,
  FLOW_HIGH_WATER_CHARS,
  FLOW_LOW_WATER_CHARS,
  FLOW_STALL_MS,
  VIEWER_MAX_UNSENT_BYTES,
  VIEWER_MESSAGE_TYPES,
  type FlowState,
  type SessionParticipant,
  type TerminalSession,
  type SessionManagerDeps,
} from "./session-types.js";

/** Session state, output buffers and flow control. */
export abstract class TerminalSessionStore {
  protected sessions = new Map<string, TerminalSession>();

  protected flow = new WeakMap<WebSocket, FlowState>();

  protected takeoverListeners = new WeakMap<WebSocket, () => void>();

  protected healthCheckTimer: NodeJS.Timeout | null = null;

  protected readonly log: FeatureLogger;

  protected get livenessTiming(): LivenessTiming | undefined {
    return this.deps.livenessTiming;
  }

  constructor(protected readonly deps: SessionManagerDeps) {
    this.log = deps.log;
    this.healthCheckTimer = setInterval(
      () => this.healthCheck(),
      HEALTH_CHECK_INTERVAL_MS,
    );
    countSessions("ssh_terminal", () => this.sessions.size);
  }

  getSession(sessionId: string | null): TerminalSession | null {
    if (!sessionId) return null;
    return this.sessions.get(sessionId) ?? null;
  }

  /** Finds the owner's participant entry, if currently attached. */
  getOwnerParticipant(session: TerminalSession): SessionParticipant | null {
    for (const participant of session.participants.values()) {
      if (participant.isOwner) return participant;
    }
    return null;
  }

  protected getOwnerEntry(
    session: TerminalSession,
  ): [string, SessionParticipant] | null {
    for (const entry of session.participants.entries()) {
      if (entry[1].isOwner) return entry;
    }
    return null;
  }

  /** Fans out a message to every OPEN participant socket; skips closed ones and send failures. */
  broadcast(
    sessionId: string,
    message: object,
    include?: (participant: SessionParticipant) => boolean,
  ): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    const payload = JSON.stringify(message);
    const data =
      (message as { type?: unknown; data?: unknown }).type === "data"
        ? (message as { data?: unknown }).data
        : undefined;
    const drawn = typeof data === "string" ? data.length : 0;
    const type = (message as { type?: unknown }).type;
    const forViewers =
      typeof type === "string" && VIEWER_MESSAGE_TYPES.has(type);
    for (const participant of session.participants.values()) {
      if (participant.ws.readyState !== WebSocket.OPEN) continue;
      if (!participant.isOwner) {
        if (!forViewers) continue;
        if ((participant.ws.bufferedAmount ?? 0) > VIEWER_MAX_UNSENT_BYTES) {
          participant.ws.terminate();
          continue;
        }
      }
      if (include && !include(participant)) continue;
      try {
        participant.ws.send(payload);
        if (drawn) this.countSent(participant.ws, drawn);
      } catch {
        /* ignore individual send failures, keep broadcasting to the rest */
      }
    }
  }

  /** Runs when another socket of the same user takes this one's session over. */
  onTakenOver(ws: WebSocket, listener: () => void): void {
    this.takeoverListeners.set(ws, listener);
  }

  /** The socket's tab acks what its terminal drew; see ack(). */
  enableFlowControl(ws: WebSocket): void {
    if (!this.flow.has(ws)) {
      this.flow.set(ws, { unacked: 0, lastAckAt: Date.now() });
    }
  }

  /** The tab drew this many characters of output. */
  ack(ws: WebSocket, chars: number): void {
    const state = this.flow.get(ws);
    if (!state || !Number.isFinite(chars) || chars <= 0) return;
    state.unacked = Math.max(0, state.unacked - Math.floor(chars));
    state.lastAckAt = Date.now();
    state.onAck?.();
  }

  protected countSent(ws: WebSocket, chars: number): void {
    const state = this.flow.get(ws);
    if (!state) return;
    if (state.unacked === 0) state.lastAckAt = Date.now();
    state.unacked += chars;
  }

  /** The output the owner's tab has not drawn yet, when it acks. */
  pendingDrawChars(sessionId: string): number {
    const ws = this.openOwnerSocket(sessionId);
    const state = ws && this.flow.get(ws);
    if (!state || Date.now() - state.lastAckAt > FLOW_STALL_MS) return 0;
    return state.unacked;
  }

  /** The owner's unsent backlog. */
  pendingSendBytes(sessionId: string): number {
    return this.openOwnerSocket(sessionId)?.bufferedAmount ?? 0;
  }

  private openOwnerSocket(sessionId: string): WebSocket | null {
    const session = this.sessions.get(sessionId);
    const ws = session && this.getOwnerParticipant(session)?.ws;
    return ws?.readyState === WebSocket.OPEN ? ws : null;
  }

  /**
   * Pauses the shell while the owner is backed up (unsent bytes, or output
   * its terminal has not drawn yet), so fast output like `yes` or a big cat
   * cannot pile up in server or browser memory. Call after a broadcast.
   */
  applyBackpressure(sessionId: string, stream: ClientChannel): void {
    const session = this.sessions.get(sessionId);
    if (!session || session.drainTimer) return;
    if (
      this.pendingSendBytes(sessionId) < SEND_HIGH_WATER_BYTES &&
      this.pendingDrawChars(sessionId) < FLOW_HIGH_WATER_CHARS
    )
      return;
    stream.pause();
    const owner = this.openOwnerSocket(sessionId);
    const state = owner ? this.flow.get(owner) : undefined;
    const resumeWhenDrained = () => {
      const live = this.sessions.get(sessionId);
      if (
        live &&
        (this.pendingSendBytes(sessionId) > SEND_LOW_WATER_BYTES ||
          this.pendingDrawChars(sessionId) > FLOW_LOW_WATER_CHARS)
      )
        return;
      clearInterval(timer);
      if (state) state.onAck = undefined;
      if (live) live.drainTimer = null;
      stream.resume();
    };
    const timer = setInterval(resumeWhenDrained, SEND_DRAIN_POLL_MS);
    if (state) state.onAck = resumeWhenDrained;
    session.drainTimer = timer;
  }

  /** Finds the participant entry (owner or not) for a given socket. */
  getParticipantForWs(
    session: TerminalSession,
    ws: WebSocket,
  ): SessionParticipant | null {
    for (const participant of session.participants.values()) {
      if (participant.ws === ws) return participant;
    }
    return null;
  }

  /** Tells participants whether the session is recorded, so it shows. */
  sendRecordingNotice(session: TerminalSession, only?: WebSocket): void {
    if (!session.recorder) return;
    const message = JSON.stringify(recordingMessage(session.recorder.state));
    for (const participant of session.participants.values()) {
      if (only && participant.ws !== only) continue;
      if (participant.ws.readyState !== WebSocket.OPEN) continue;
      try {
        participant.ws.send(message);
      } catch {
        /* ignore */
      }
    }
  }

  /** Every session on this server, for monitoring. */
  getAllSessions(): TerminalSession[] {
    return [...this.sessions.values()];
  }

  getUserSessions(userId: string): TerminalSession[] {
    const result: TerminalSession[] = [];
    for (const session of this.sessions.values()) {
      if (session.userId === userId) {
        result.push(session);
      }
    }
    return result;
  }

  bufferOutput(sessionId: string, data: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    session.liveness?.output();
    session.outputBuffer.push(data);
    session.outputBufferBytes += data.length;
    session.outputTail =
      data.length >= 256
        ? data.slice(-256)
        : (session.outputTail + data).slice(-256);

    // Drop old chunks by moving a start index; Array.shift is O(n) per
    // chunk once the buffer holds many small chunks.
    const buffer = session.outputBuffer;
    while (
      session.outputBufferBytes > MAX_BUFFER_BYTES &&
      session.outputBufferStart < buffer.length
    ) {
      session.outputBufferBytes -= buffer[session.outputBufferStart].length;
      buffer[session.outputBufferStart++] = "";
    }
    if (
      session.outputBufferStart > 1024 &&
      session.outputBufferStart * 2 > buffer.length
    ) {
      session.outputBuffer = buffer.slice(session.outputBufferStart);
      session.outputBufferStart = 0;
    }

    for (const listener of session.dataListeners) {
      try {
        listener(data);
      } catch {
        // A listener that throws must not break the session.
      }
    }

    session.recorder?.output(data);
  }

  bufferInput(sessionId: string, data: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.liveness?.input();
    session.recorder?.input(data);
  }

  resizeSession(sessionId: string, cols: number, rows: number): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.cols = cols;
    session.rows = rows;
    this.broadcast(sessionId, { type: "resized", cols, rows });
    this.bufferResize(sessionId, cols, rows);
  }

  bufferResize(sessionId: string, cols: number, rows: number): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.recorder?.resize(cols, rows);
  }

  getBuffer(session: TerminalSession): string | null {
    if (session.outputBufferStart >= session.outputBuffer.length) return null;
    return session.outputBufferStart === 0
      ? session.outputBuffer.join("")
      : session.outputBuffer.slice(session.outputBufferStart).join("");
  }

  protected getTimeoutMs(): number {
    const minutes = this.deps.getTimeoutMinutes();
    return (
      (Number.isFinite(minutes) && minutes > 0
        ? minutes
        : DEFAULT_TIMEOUT_MINUTES) * 60_000
    );
  }

  protected abstract healthCheck(): void;
  abstract destroySession(sessionId: string): void;
}
