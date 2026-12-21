import { randomUUID } from "crypto";
import { type Client, type ClientChannel } from "ssh2";
import { WebSocket } from "ws";
import { runDetached } from "./detached.js";
import { createLivenessCheck, probeHost } from "./liveness.js";
import type { RecordingSink } from "./services.js";
import {
  MAX_SESSIONS_PER_USER,
  type TerminalSession,
} from "./session-types.js";
import { TerminalSessionStore } from "./session-store.js";

export {
  DEFAULT_TIMEOUT_MINUTES,
  isMessageAllowedForParticipant,
  type SessionParticipant,
  type TerminalSession,
} from "./session-types.js";

export class TerminalSessionManager extends TerminalSessionStore {
  createSession(
    userId: string,
    hostId: number,
    hostName: string,
    cols: number,
    rows: number,
    tabInstanceId?: string,
    sessionLoggingEnabled = true,
  ): string {
    const userSessions = this.getUserSessions(userId);
    if (userSessions.length >= MAX_SESSIONS_PER_USER) {
      const detached = userSessions
        .filter((s) => this.getOwnerParticipant(s) === null)
        .sort(
          (a, b) =>
            (a.lastDetachedAt ?? a.createdAt) -
            (b.lastDetachedAt ?? b.createdAt),
        );
      if (detached.length > 0) {
        this.destroySession(detached[0].id);
      }
    }

    if (tabInstanceId) {
      const tabSessions = userSessions.filter(
        (s) => s.tabInstanceId === tabInstanceId,
      );
      for (const existing of tabSessions) {
        const isLiveSession =
          existing.isConnected &&
          existing.sshStream != null &&
          !existing.sshStream.destroyed;
        if (isLiveSession) {
          // Don't destroy a live session (even if detached), the caller should attach instead
          this.log.warn(
            "Tab instance has live session, skipping duplicate create",
            {
              operation: "session_tab_duplicate_skip",
              existingSessionId: existing.id,
              tabInstanceId,
              hasAttachedWs: this.getOwnerParticipant(existing) !== null,
            },
          );
          return existing.id;
        }
        this.log.warn("Tab instance already has session, destroying old", {
          operation: "session_tab_duplicate_cleanup",
          existingSessionId: existing.id,
          tabInstanceId,
        });
        this.destroySession(existing.id);
      }
    }

    const id = randomUUID();
    const now = Date.now();
    let recordingSink: Promise<RecordingSink | null> | null = null;
    let recordingHeader: string | null = null;
    if (sessionLoggingEnabled) {
      // Events recorded before this resolves wait in pendingRecordingData.
      recordingSink = this.deps
        .getRecordings()
        .then(
          (recordings) =>
            recordings?.open({
              sessionId: id,
              hostId,
              userId,
              protocol: "ssh",
              format: "asciicast",
              startedAt: now,
            }) ?? null,
        )
        .catch((err) => {
          this.log.warn("Could not start a session recording", {
            operation: "session_recording_open_error",
            sessionId: id,
            error: err instanceof Error ? err.message : String(err),
          });
          return null;
        });
    }
    if (recordingSink) {
      recordingHeader = `${JSON.stringify({
        version: 2,
        width: cols,
        height: rows,
        timestamp: Math.floor(now / 1000),
        env: { TERM: "xterm-256color", SHELL: "/bin/sh" },
      })}\n`;
    }
    const session: TerminalSession = {
      id,
      userId,
      hostId,
      hostName,
      tabInstanceId,
      agent: false,
      sshConn: null,
      sshStream: null,
      jumpClient: null,
      cols,
      rows,
      isConnected: false,
      createdAt: now,
      participants: new Map(),
      lastDetachedAt: null,
      detachTimeout: null,
      outputBuffer: [],
      outputBufferStart: 0,
      outputBufferBytes: 0,
      outputTail: "",
      dataListeners: new Set(),
      recordingSink,
      recording: false,
      recordingHeader,
      recordingBytes: 0,
      recordingWriteChain: Promise.resolve(),
      recordingPersistChain: Promise.resolve(),
      pendingRecordingData: "",
      recordingFlushTimer: null,
      drainTimer: null,
      tmuxSessionName: null,
      tmuxSessionCreated: null,
      sessionLoggingEnabled: !!recordingSink,
      sessionStartedAt: now,
      lastPersistedBytes: 0,
      terminatedByOwner: false,
      terminationReason: null,
      liveness: null,
    };
    this.sessions.set(id, session);
    if (recordingSink) {
      void recordingSink.then((sink) => {
        const live = this.sessions.get(id);
        if (!live) return;
        if (!sink) {
          // Nobody records sessions right now.
          live.sessionLoggingEnabled = false;
          live.recordingSink = null;
          return;
        }
        live.recording = true;
        this.sendRecordingNotice(live);
      });
    }

    this.log.info("Terminal session created", {
      operation: "session_created",
      sessionId: id,
      userId,
      hostId,
    });

    return id;
  }

  setSSHState(
    sessionId: string,
    conn: Client,
    stream: ClientChannel,
    jumpClient?: Client | null,
  ): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    session.sshConn = conn;
    session.sshStream = stream;
    session.jumpClient = jumpClient ?? null;
    session.isConnected = true;
    session.liveness?.stop();
    session.liveness = createLivenessCheck(
      (answered) => probeHost(conn, answered),
      () => this.loseSession(sessionId),
      this.livenessTiming,
    );
  }

  /** Ends a session whose host stopped answering, so the client can reconnect. */
  private loseSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.log.warn("Host stopped answering, ending the session", {
      operation: "terminal_link_lost",
      sessionId,
      hostId: session.hostId,
    });
    this.broadcast(sessionId, {
      type: "disconnected",
      message: "Connection lost",
    });
    // end() would wait on a link that is gone.
    try {
      session.sshConn?.destroy();
    } catch {
      /* ignore */
    }
    session.sshConn = null;
    this.destroySession(sessionId);
  }

  markAgent(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (session) session.agent = true;
  }

  /** Restarts the idle timer of a session no tab is attached to. */
  keepAlive(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (session && !this.getOwnerParticipant(session)) {
      this.detachWs(sessionId);
    }
  }

  attachWs(
    sessionId: string,
    userId: string,
    ws: WebSocket,
    tabInstanceId?: string,
  ): TerminalSession | null {
    const session = this.sessions.get(sessionId);
    if (!session) {
      this.log.warn("Session not found for attachment", {
        operation: "session_attach_not_found",
        sessionId,
        userId,
      });
      return null;
    }
    if (session.userId !== userId) {
      this.log.warn("Session userId mismatch", {
        operation: "session_attach_user_mismatch",
        sessionId,
        expectedUserId: session.userId,
        providedUserId: userId,
      });
      return null;
    }
    if (!session.isConnected) {
      this.log.warn("Session not connected", {
        operation: "session_attach_not_connected",
        sessionId,
        userId,
        createdAt: session.createdAt,
        elapsed: Date.now() - session.createdAt,
      });
      return null;
    }

    const ownerParticipant = this.getOwnerParticipant(session);
    const isDetached =
      !ownerParticipant || ownerParticipant.ws.readyState !== WebSocket.OPEN;
    const isOriginalTab =
      (session.attachedTabInstanceId ?? session.tabInstanceId) ===
      tabInstanceId;

    if (
      !isDetached &&
      !isOriginalTab &&
      session.tabInstanceId &&
      tabInstanceId
    ) {
      this.log.warn("Session actively attached to different tab instance", {
        operation: "session_attach_instance_conflict",
        sessionId,
        sessionInstanceId: session.tabInstanceId,
        providedInstanceId: tabInstanceId,
      });
      try {
        ws.send(
          JSON.stringify({
            type: "sessionExpired",
            sessionId,
            message: "Session belongs to a different tab instance",
          }),
        );
      } catch {
        /* ignore */
      }
      return null;
    }

    if (
      session.tabInstanceId &&
      tabInstanceId &&
      session.tabInstanceId !== tabInstanceId
    ) {
      this.log.info(
        "Session attached to different tab instance (split-screen)",
        {
          operation: "session_attach_split_screen",
          originalInstanceId: session.tabInstanceId,
          newInstanceId: tabInstanceId,
          sessionId,
        },
      );
    }

    const ownerEntry = this.getOwnerEntry(session);
    if (ownerEntry && ownerEntry[1].ws !== ws) {
      const replaced = ownerEntry[1].ws;
      // The old socket lets go first, so a disconnect it sends next (an app
      // closing its screen) can't end the session that just moved here.
      this.takeoverListeners.get(replaced)?.();
      try {
        ownerEntry[1].ws.send(
          JSON.stringify({
            type: "sessionTakenOver",
            sessionId,
            message: "Session was attached from another tab",
          }),
        );
      } catch {
        /* ignore */
      }
      session.participants.delete(ownerEntry[0]);
    }

    if (session.detachTimeout) {
      clearTimeout(session.detachTimeout);
      session.detachTimeout = null;
    }

    const participantId = randomUUID();
    session.participants.set(participantId, {
      ws,
      userId,
      permissionLevel: "read-write",
      isOwner: true,
      tabInstanceId,
    });
    session.attachedTabInstanceId = tabInstanceId;
    session.lastDetachedAt = null;
    this.broadcastParticipants(sessionId);
    if (session.recording) this.sendRecordingNotice(session, ws);

    this.log.info("WebSocket attached to session", {
      operation: "session_attach",
      sessionId,
      userId,
      tabInstanceId,
    });

    return session;
  }

  /**
   * Adds a non-owner participant (in-app share join or anonymous link guest).
   * Purely additive - never evicts the owner or any other participant.
   */
  joinAsParticipant(
    sessionId: string,
    ws: WebSocket,
    opts: {
      userId: string | null;
      permissionLevel: "read-write" | "read-only";
      displayName?: string;
      guestLabel?: string;
      tabInstanceId?: string;
      shareId?: string;
    },
  ): TerminalSession | null {
    const session = this.sessions.get(sessionId);
    if (!session || !session.isConnected) return null;

    const participantId = randomUUID();
    session.participants.set(participantId, {
      ws,
      userId: opts.userId,
      permissionLevel: opts.permissionLevel,
      isOwner: false,
      displayName: opts.displayName,
      guestLabel: opts.guestLabel,
      tabInstanceId: opts.tabInstanceId,
      joinedViaShareId: opts.shareId,
    });
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: "resized",
          cols: session.cols,
          rows: session.rows,
        }),
      );
    }
    if (session.recording) this.sendRecordingNotice(session, ws);
    this.broadcastParticipants(sessionId);

    this.log.info("Participant joined shared session", {
      operation: "session_join_participant",
      sessionId,
      userId: opts.userId,
      permissionLevel: opts.permissionLevel,
      shareId: opts.shareId,
    });

    return session;
  }

  /**
   * Tells everyone in a shared session who is present. Sent on join and
   * leave, and only while someone besides the owner is (or just was) in the
   * room - a solo owner never receives presence traffic.
   */
  private broadcastParticipants(sessionId: string, includeSolo = false): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    const participants = Array.from(session.participants.values()).map(
      (participant) => ({
        isOwner: participant.isOwner,
        permissionLevel: participant.permissionLevel,
        label: participant.displayName ?? participant.guestLabel ?? null,
      }),
    );
    if (
      !includeSolo &&
      participants.every((participant) => participant.isOwner)
    )
      return;
    // Link guests are anonymous viewers; they do not get the roster.
    this.broadcast(
      sessionId,
      { type: "participants", participants },
      (participant) => participant.userId !== null,
    );
  }

  /** The anonymous link guests watching through one share. */
  listShareGuests(
    sessionId: string,
    shareId: string,
  ): { label: string | null }[] {
    const session = this.sessions.get(sessionId);
    if (!session) return [];
    return Array.from(session.participants.values())
      .filter(
        (participant) =>
          participant.userId === null &&
          participant.joinedViaShareId === shareId,
      )
      .map((participant) => ({ label: participant.guestLabel ?? null }));
  }

  /**
   * Grants stage control: participants joined via this share become
   * read-write only while they are the controller. The owner is untouched.
   */
  setRoomShareControl(
    sessionId: string,
    shareId: string,
    controllerUserId: string | null,
  ): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    for (const participant of session.participants.values()) {
      if (participant.isOwner || participant.joinedViaShareId !== shareId)
        continue;
      participant.permissionLevel =
        controllerUserId && participant.userId === controllerUserId
          ? "read-write"
          : "read-only";
    }
  }

  /**
   * Disconnects non-owner participants that joined through one share.
   * Supplying userId narrows the kick to that authenticated user; null targets
   * anonymous guests. Omitting it revokes the share for every participant.
   */
  disconnectShareParticipants(
    sessionId: string,
    shareId: string,
    options: { userId?: string | null; reason: string },
  ): number {
    const session = this.sessions.get(sessionId);
    if (!session) return 0;
    const filterByUser = Object.hasOwn(options, "userId");
    let disconnected = 0;
    for (const [id, participant] of session.participants.entries()) {
      if (
        participant.isOwner ||
        participant.joinedViaShareId !== shareId ||
        (filterByUser && participant.userId !== options.userId)
      ) {
        continue;
      }
      session.participants.delete(id);
      disconnected += 1;
      if (participant.ws.readyState === WebSocket.OPEN) {
        try {
          participant.ws.send(
            JSON.stringify({
              type: "sessionExpired",
              sessionId,
              message: options.reason,
            }),
          );
          participant.ws.close(1008, options.reason);
        } catch {
          participant.ws.terminate();
        }
      }
    }
    if (disconnected > 0) this.broadcastParticipants(sessionId, true);
    return disconnected;
  }

  /**
   * Removes a non-owner participant's socket. No detach timeout or session
   * destruction side effects - a guest leaving must never end the session.
   */
  removeParticipant(sessionId: string, ws: WebSocket): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    for (const [id, participant] of session.participants.entries()) {
      if (participant.ws === ws && !participant.isOwner) {
        session.participants.delete(id);
        this.broadcastParticipants(sessionId, true);
        this.log.info("Participant left shared session", {
          operation: "session_leave_participant",
          sessionId,
          userId: participant.userId,
        });
        return;
      }
    }
  }

  /** Broadcasts termination to all guests, then destroys the session. */
  ownerEndSession(sessionId: string, reason: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    this.broadcast(sessionId, { type: "sessionTerminatedByOwner", reason });
    session.terminatedByOwner = true;
    session.terminationReason = reason;

    this.log.info("Owner ended shared session", {
      operation: "session_owner_end",
      sessionId,
      reason,
    });

    this.destroySession(sessionId);
  }

  detachWs(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    if (session.detachTimeout) {
      clearTimeout(session.detachTimeout);
      session.detachTimeout = null;
    }

    const ownerEntry = this.getOwnerEntry(session);
    if (ownerEntry) {
      session.participants.delete(ownerEntry[0]);
    }
    session.lastDetachedAt = Date.now();

    // Persist log immediately when the user detaches so it appears right away,
    // regardless of whether the session is later reattached or times out.
    this.maybePersistLog(session);

    const timeoutMs = this.getTimeoutMs();

    session.detachTimeout = setTimeout(() => {
      this.log.info("Session idle timeout expired", {
        operation: "session_idle_timeout",
        sessionId,
        userId: session.userId,
      });
      this.destroySession(sessionId);
    }, timeoutMs);

    this.log.info("WebSocket detached from session", {
      operation: "session_detach",
      sessionId,
      userId: session.userId,
      timeoutMinutes: timeoutMs / 60_000,
    });
  }

  destroySession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    session.liveness?.stop();
    session.liveness = null;
    if (session.detachTimeout) {
      clearTimeout(session.detachTimeout);
      session.detachTimeout = null;
    }
    if (session.drainTimer) {
      clearInterval(session.drainTimer);
      session.drainTimer = null;
    }

    this.maybePersistLog(session, true);
    if (session.recordingSink && session.recordingBytes === 0) {
      void session.recordingSink.then((sink) =>
        runDetached(() => sink?.discard()),
      );
    }
    session.dataListeners.clear();

    for (const participant of session.participants.values()) {
      if (participant.isOwner) continue;
      if (participant.ws.readyState !== WebSocket.OPEN) continue;
      try {
        participant.ws.send(
          JSON.stringify({
            type: "sessionExpired",
            sessionId,
            message: "Session has ended",
          }),
        );
      } catch {
        /* ignore */
      }
    }
    session.participants.clear();

    if (session.sshStream) {
      try {
        session.sshStream.end();
      } catch {
        /* ignore */
      }
      session.sshStream = null;
    }

    if (session.sshConn) {
      try {
        session.sshConn.end();
      } catch {
        /* ignore */
      }
      session.sshConn = null;
    }

    if (session.jumpClient) {
      try {
        session.jumpClient.end();
      } catch {
        /* ignore */
      }
      session.jumpClient = null;
    }

    session.isConnected = false;
    session.outputBuffer = [];
    session.outputBufferStart = 0;
    session.outputBufferBytes = 0;

    this.sessions.delete(sessionId);

    this.log.info("Terminal session destroyed", {
      operation: "session_destroyed",
      sessionId,
      userId: session.userId,
      hostId: session.hostId,
    });
  }

  protected healthCheck(): void {
    const toDestroy: string[] = [];
    const now = Date.now();
    const GRACE_PERIOD_MS = 10_000;

    for (const [id, session] of this.sessions) {
      if (!session.isConnected) continue;

      const hasOpenParticipant = Array.from(session.participants.values()).some(
        (p) => p.ws.readyState === WebSocket.OPEN,
      );
      if (hasOpenParticipant) {
        continue;
      }

      if (session.sshStream?.destroyed) {
        const detachedDuration = session.lastDetachedAt
          ? now - session.lastDetachedAt
          : 0;

        if (detachedDuration > GRACE_PERIOD_MS) {
          this.log.info(
            "SSH stream destroyed during detach window, cleaning up",
            {
              operation: "session_health_check_stream_destroyed",
              sessionId: id,
              userId: session.userId,
              detachedFor: detachedDuration,
            },
          );
          toDestroy.push(id);
        }
      }

      if (!session.sshConn) {
        toDestroy.push(id);
      }
    }

    for (const id of toDestroy) {
      this.destroySession(id);
    }
  }

  destroyAll(): void {
    for (const id of [...this.sessions.keys()]) {
      this.destroySession(id);
    }
    if (this.healthCheckTimer) {
      clearInterval(this.healthCheckTimer);
      this.healthCheckTimer = null;
    }
  }
}
