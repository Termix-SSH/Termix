import { type ClientChannel } from "ssh2";
import { WebSocket } from "ws";
import { runDetached } from "./detached.js";
import type { TerminalLogger } from "./helpers.js";
import { type LivenessTiming } from "./liveness.js";
import {
  MAX_BUFFER_BYTES,
  DEFAULT_TIMEOUT_MINUTES,
  HEALTH_CHECK_INTERVAL_MS,
  RECORDING_FLUSH_INTERVAL_MS,
  SEND_HIGH_WATER_BYTES,
  SEND_LOW_WATER_BYTES,
  SEND_DRAIN_POLL_MS,
  FLOW_HIGH_WATER_CHARS,
  FLOW_LOW_WATER_CHARS,
  FLOW_STALL_MS,
  type FlowState,
  type SessionParticipant,
  type TerminalSession,
  type SessionManagerDeps,
} from "./session-types.js";

/** Session state, output buffers, flow control and recording. */
export abstract class TerminalSessionStore {
  protected sessions = new Map<string, TerminalSession>();

  protected flow = new WeakMap<WebSocket, FlowState>();

  protected takeoverListeners = new WeakMap<WebSocket, () => void>();

  protected healthCheckTimer: NodeJS.Timeout | null = null;

  protected readonly log: TerminalLogger;

  protected get livenessTiming(): LivenessTiming | undefined {
    return this.deps.livenessTiming;
  }

  constructor(protected readonly deps: SessionManagerDeps) {
    this.log = deps.log;
    this.healthCheckTimer = setInterval(
      () => this.healthCheck(),
      HEALTH_CHECK_INTERVAL_MS,
    );
  }

  getSession(sessionId: string | null): TerminalSession | null {
    if (!sessionId) return null;
    return this.sessions.get(sessionId) ?? null;
  }

  /** Finds the owner's participant entry, if currently attached. */
  protected getOwnerParticipant(
    session: TerminalSession,
  ): SessionParticipant | null {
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
    for (const participant of session.participants.values()) {
      if (participant.ws.readyState !== WebSocket.OPEN) continue;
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
  }

  protected countSent(ws: WebSocket, chars: number): void {
    const state = this.flow.get(ws);
    if (!state) return;
    if (state.unacked === 0) state.lastAckAt = Date.now();
    state.unacked += chars;
  }

  /** The most output any acking tab of the session has not drawn yet. */
  pendingDrawChars(sessionId: string): number {
    const session = this.sessions.get(sessionId);
    if (!session) return 0;
    const now = Date.now();
    let max = 0;
    for (const participant of session.participants.values()) {
      if (participant.ws.readyState !== WebSocket.OPEN) continue;
      const state = this.flow.get(participant.ws);
      if (!state || now - state.lastAckAt > FLOW_STALL_MS) continue;
      max = Math.max(max, state.unacked);
    }
    return max;
  }

  /** The largest unsent backlog among a session's open sockets. */
  pendingSendBytes(sessionId: string): number {
    const session = this.sessions.get(sessionId);
    if (!session) return 0;
    let max = 0;
    for (const participant of session.participants.values()) {
      if (participant.ws.readyState !== WebSocket.OPEN) continue;
      max = Math.max(max, participant.ws.bufferedAmount ?? 0);
    }
    return max;
  }

  /**
   * Pauses the shell while a viewer is backed up (unsent bytes, or output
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
    const timer = setInterval(() => {
      const live = this.sessions.get(sessionId);
      if (
        live &&
        (this.pendingSendBytes(sessionId) > SEND_LOW_WATER_BYTES ||
          this.pendingDrawChars(sessionId) > FLOW_LOW_WATER_CHARS)
      )
        return;
      clearInterval(timer);
      if (live) live.drainTimer = null;
      stream.resume();
    }, SEND_DRAIN_POLL_MS);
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

  protected maybePersistLog(session: TerminalSession, force = false): void {
    if (!session.sessionLoggingEnabled) return;
    if (session.recordingFlushTimer) {
      clearTimeout(session.recordingFlushTimer);
      session.recordingFlushTimer = null;
      this.flushRecording(session);
    }
    if (session.recordingBytes === 0) return;
    if (!force && session.recordingBytes === session.lastPersistedBytes) return;
    session.lastPersistedBytes = session.recordingBytes;
    session.recordingPersistChain = session.recordingPersistChain
      .then(() => this.persistSessionLog(session))
      .catch((err) => {
        this.log.warn("Failed to persist session log", {
          operation: "session_log_persist_error",
          sessionId: session.id,
          error: err instanceof Error ? err.message : String(err),
        });
      });
  }

  protected async persistSessionLog(session: TerminalSession): Promise<void> {
    if (!session.recordingSink) return;
    await session.recordingWriteChain;
    const sink = await session.recordingSink;
    if (!sink) return;
    const endedAt = Date.now();
    const duration = Math.floor((endedAt - session.sessionStartedAt) / 1000);

    try {
      await runDetached(() =>
        sink.persist({
          endedAt,
          durationSeconds: duration,
          terminatedByOwner: session.terminatedByOwner,
          terminationReason: session.terminationReason,
        }),
      );
    } catch (err) {
      this.log.warn("Failed to insert session recording row", {
        operation: "session_recording_insert_error",
        sessionId: session.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    this.log.info("Session log persisted", {
      operation: "session_log_persisted",
      sessionId: session.id,
      userId: session.userId,
      hostId: session.hostId,
      duration,
      bytes: session.recordingBytes,
    });
  }

  /** Tells participants the session is recorded, so the terminal shows it. */
  sendRecordingNotice(session: TerminalSession, only?: WebSocket): void {
    const message = JSON.stringify({ type: "recording", active: true });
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

    this.recordSessionEvent(session, "o", data);
  }

  bufferInput(sessionId: string, data: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.liveness?.input();
    this.recordSessionEvent(session, "i", data);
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
    this.recordSessionEvent(session, "r", `${cols}x${rows}`);
  }

  protected recordSessionEvent(
    session: TerminalSession,
    type: "i" | "o" | "r",
    data: string,
  ): void {
    if (!session.sessionLoggingEnabled || !session.recordingSink || !data)
      return;
    const elapsed = (Date.now() - session.sessionStartedAt) / 1000;
    const line = `${JSON.stringify([elapsed, type, data])}\n`;
    session.recordingBytes += Buffer.byteLength(line);
    session.pendingRecordingData += line;

    if (!session.recordingFlushTimer) {
      session.recordingFlushTimer = setTimeout(() => {
        session.recordingFlushTimer = null;
        this.flushRecording(session);
      }, RECORDING_FLUSH_INTERVAL_MS);
    }
  }

  /**
   * Coalesces buffered recording lines into one write, chained so they land
   * in order. Never one write per chunk: that starved the libuv threadpool
   * (issue #1049).
   */
  protected flushRecording(session: TerminalSession): void {
    const pendingSink = session.recordingSink;
    if (!pendingSink || !session.pendingRecordingData) return;
    const chunk = session.pendingRecordingData;
    session.pendingRecordingData = "";
    const firstWrite = session.recordingBytes === Buffer.byteLength(chunk);

    session.recordingWriteChain = session.recordingWriteChain
      .then(async () => {
        const sink = await pendingSink;
        if (!sink) return;
        await runDetached(() =>
          sink.append(
            firstWrite ? `${session.recordingHeader}${chunk}` : chunk,
          ),
        );
      })
      .catch((err) => {
        this.log.warn("Failed to write session recording", {
          operation: "session_recording_write_error",
          sessionId: session.id,
          error: err instanceof Error ? err.message : String(err),
        });
      });
  }

  flushBuffer(session: TerminalSession): string | null {
    const data = this.getBuffer(session);
    session.outputBuffer = [];
    session.outputBufferStart = 0;
    session.outputBufferBytes = 0;
    return data;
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
  abstract destroySession(sessionId: string, reason?: string): void;
}
