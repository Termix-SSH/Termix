import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  TerminalSessionManager,
  isMessageAllowedForParticipant,
} from "../../../features/ssh-terminal/session-manager.js";
import type { RecordingSink } from "../../../features/ssh-terminal/services.js";
import { AsyncLocalStorage } from "node:async_hooks";
import {
  bindDetached,
  resetDetachedForTests,
} from "../../../features/ssh-terminal/detached.js";

// A recordings.writer provider that keeps what it was given.
const appends = vi.fn<(chunk: string) => Promise<void>>();
const persists = vi.fn<RecordingSink["persist"]>();
const discards = vi.fn();
const opens = vi.fn();

const log = { info: vi.fn(), success: vi.fn(), warn: vi.fn(), error: vi.fn() };
const sessionManager = new TerminalSessionManager({
  log,
  getTimeoutMinutes: () => 30,
  getRecordings: async () => ({
    open: async (meta) => {
      opens(meta);
      return { append: appends, persist: persists, discard: discards };
    },
  }),
});

// Minimal fake WebSocket - only the surface session-manager touches.
function makeFakeWs(readyState = 1 /* OPEN */) {
  return {
    readyState,
    send: vi.fn(),
    close: vi.fn(),
    terminate: vi.fn(),
  } as unknown as import("ws").WebSocket;
}
const WS_OPEN = 1;
const WS_CLOSED = 3;

describe("TerminalSessionManager - session logging", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    appends.mockResolvedValue(undefined);
    persists.mockResolvedValue(undefined);
  });

  it("createSession stores sessionLoggingEnabled=true by default", () => {
    const id = sessionManager.createSession("u1", 1, "host", 80, 24);
    const session = sessionManager.getSession(id);
    expect(session?.sessionLoggingEnabled).toBe(true);
    sessionManager.destroySession(id);
  });

  it("createSession stores sessionLoggingEnabled=false when passed", () => {
    const id = sessionManager.createSession(
      "u1",
      1,
      "host",
      80,
      24,
      undefined,
      false,
    );
    const session = sessionManager.getSession(id);
    expect(session?.sessionLoggingEnabled).toBe(false);
    sessionManager.destroySession(id);
  });

  it("does not record when sessionLoggingEnabled=false", async () => {
    const id = sessionManager.createSession(
      "u1",
      1,
      "host",
      80,
      24,
      undefined,
      false,
    );
    sessionManager.bufferOutput(id, "some output");
    sessionManager.destroySession(id);
    await new Promise((r) => setTimeout(r, 20));
    expect(opens).not.toHaveBeenCalled();
    expect(appends).not.toHaveBeenCalled();
  });

  it("hands the recording to the recordings service in one batch, then persists it", async () => {
    const id = sessionManager.createSession(
      "u1",
      1,
      "host",
      80,
      24,
      undefined,
      true,
    );
    sessionManager.bufferOutput(id, "terminal output data");
    sessionManager.bufferOutput(id, "more output");
    sessionManager.bufferInput(id, "ls\r");
    sessionManager.destroySession(id);
    await new Promise((r) => setTimeout(r, 20));
    // One write for the whole burst, never one per chunk (issue #1049).
    expect(appends).toHaveBeenCalledOnce();
    const chunk = appends.mock.calls[0][0];
    expect(chunk.split("\n")[0]).toContain('"version":2');
    expect(chunk).toContain("terminal output data");
    expect(chunk).toContain("more output");
    expect(persists).toHaveBeenCalledOnce();
    expect(opens).toHaveBeenCalledWith(
      expect.objectContaining({ hostId: 1, userId: "u1", protocol: "ssh" }),
    );
  });

  it("writes the recording outside the socket's call context, which ends when the socket closes", async () => {
    // Stands in for the plugin process keeping each socket's token.
    const token = new AsyncLocalStorage<string>();
    bindDetached();
    const seen: Array<string | undefined> = [];
    appends.mockImplementation(async () => {
      seen.push(token.getStore());
    });
    persists.mockImplementation(async () => {
      seen.push(token.getStore());
    });
    try {
      await token.run("socket-token", async () => {
        const id = sessionManager.createSession(
          "u1",
          1,
          "host",
          80,
          24,
          undefined,
          true,
        );
        await new Promise((r) => setTimeout(r, 0));
        sessionManager.bufferOutput(id, "output while detached");
        sessionManager.destroySession(id);
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(seen).toEqual([undefined, undefined]);
    } finally {
      resetDetachedForTests();
    }
  });

  it("does not write log file when buffer is empty", async () => {
    const id = sessionManager.createSession(
      "u1",
      1,
      "host",
      80,
      24,
      undefined,
      true,
    );
    sessionManager.destroySession(id);
    await new Promise((r) => setTimeout(r, 20));
    expect(appends).not.toHaveBeenCalled();
    expect(discards).toHaveBeenCalledOnce();
  });

  it("records nothing when no recordings service is running", async () => {
    const withoutRecordings = new TerminalSessionManager({
      log,
      getTimeoutMinutes: () => 30,
      getRecordings: async () => null,
    });
    const id = withoutRecordings.createSession("u1", 1, "host", 80, 24);
    await new Promise((r) => setTimeout(r, 0));
    expect(withoutRecordings.getSession(id)?.sessionLoggingEnabled).toBe(false);
    withoutRecordings.bufferOutput(id, "output");
    withoutRecordings.destroySession(id);
    await new Promise((r) => setTimeout(r, 20));
    expect(appends).not.toHaveBeenCalled();
    withoutRecordings.destroyAll();
  });

  it("bufferOutput trims old data when exceeding 512KB", () => {
    const id = sessionManager.createSession(
      "u1",
      1,
      "host",
      80,
      24,
      undefined,
      false,
    );
    const chunk = "x".repeat(300 * 1024);
    sessionManager.bufferOutput(id, chunk);
    sessionManager.bufferOutput(id, chunk);
    const session = sessionManager.getSession(id);
    expect(session!.outputBuffer.join("").length).toBe(
      session!.outputBufferBytes,
    );
    expect(session!.outputBufferBytes).toBeLessThanOrEqual(512 * 1024);
    sessionManager.destroySession(id);
  });

  it("keeps the newest output in order across many small chunks", () => {
    const id = sessionManager.createSession(
      "u1",
      1,
      "host",
      80,
      24,
      undefined,
      false,
    );
    const total = 100_000;
    for (let i = 0; i < total; i++) {
      sessionManager.bufferOutput(id, `${String(i).padStart(7, "0")}\n`);
    }
    const session = sessionManager.getSession(id)!;
    const text = sessionManager.getBuffer(session)!;
    expect(text.length).toBe(session.outputBufferBytes);
    expect(text.length).toBeLessThanOrEqual(512 * 1024);
    expect(text.length).toBeGreaterThan(512 * 1024 - 8);
    const lines = text.trimEnd().split("\n");
    expect(lines.at(-1)).toBe(String(total - 1).padStart(7, "0"));
    expect(Number(lines[0])).toBe(total - lines.length);
    expect(session.outputTail).toBe(text.slice(-256));
    expect(sessionManager.flushBuffer(session)).toBe(text);
    expect(sessionManager.getBuffer(session)).toBeNull();
    sessionManager.bufferOutput(id, "again");
    expect(sessionManager.getBuffer(session)).toBe("again");
    sessionManager.destroySession(id);
  });
});

describe("TerminalSessionManager - multiplayer participants", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    appends.mockResolvedValue(undefined);
    persists.mockResolvedValue(undefined);
  });

  function createConnectedSession(): string {
    const id = sessionManager.createSession(
      "owner-1",
      1,
      "host",
      80,
      24,
      undefined,
      false,
    );
    // Mark connected without a real ssh2 stream - only isConnected is read
    // by attachWs/joinAsParticipant.
    const session = sessionManager.getSession(id)!;
    session.isConnected = true;
    return id;
  }

  it("sends the presenter dimensions before a participant replays output", () => {
    const id = createConnectedSession();
    const session = sessionManager.getSession(id)!;
    session.cols = 132;
    session.rows = 40;
    const ws = makeFakeWs();
    sessionManager.joinAsParticipant(id, ws, {
      userId: "viewer",
      permissionLevel: "read-only",
    });
    expect(JSON.parse(vi.mocked(ws.send).mock.calls[0][0] as string)).toEqual({
      type: "resized",
      cols: 132,
      rows: 40,
    });
    sessionManager.destroySession(id);
  });

  it("broadcasts later size changes and retains them for new participants", () => {
    const id = createConnectedSession();
    const owner = makeFakeWs();
    const viewer = makeFakeWs();
    sessionManager.attachWs(id, "owner-1", owner);
    sessionManager.joinAsParticipant(id, viewer, {
      userId: "viewer",
      permissionLevel: "read-only",
    });
    sessionManager.resizeSession(id, 100, 35);
    const message = JSON.stringify({ type: "resized", cols: 100, rows: 35 });
    expect(owner.send).toHaveBeenCalledWith(message);
    expect(viewer.send).toHaveBeenCalledWith(message);
    const newcomer = makeFakeWs();
    sessionManager.joinAsParticipant(id, newcomer, {
      userId: null,
      permissionLevel: "read-only",
    });
    expect(vi.mocked(newcomer.send).mock.calls[0][0]).toBe(message);
    sessionManager.destroySession(id);
  });

  it("joinAsParticipant adds a participant without evicting the owner", () => {
    const id = createConnectedSession();
    const ownerWs = makeFakeWs();
    sessionManager.attachWs(id, "owner-1", ownerWs);

    const guestWs = makeFakeWs();
    const session = sessionManager.joinAsParticipant(id, guestWs, {
      userId: null,
      permissionLevel: "read-only",
      guestLabel: "Guest",
    });

    expect(session).not.toBeNull();
    expect(session!.participants.size).toBe(2);
    const ownerParticipant = sessionManager.getParticipantForWs(
      session!,
      ownerWs,
    );
    expect(ownerParticipant?.isOwner).toBe(true);
    // The join is announced to everyone already in the session - and that is
    // the only unsolicited message the owner receives.
    expect(ownerWs.send).toHaveBeenCalledTimes(1);
    const announced = JSON.parse(
      (ownerWs.send as ReturnType<typeof vi.fn>).mock.calls[0][0] as string,
    );
    expect(announced.type).toBe("participants");
    expect(announced.participants).toHaveLength(2);

    sessionManager.destroySession(id);
  });

  it("keeps the roster from link guests and lists them per share", () => {
    const id = createConnectedSession();
    const ownerWs = makeFakeWs();
    sessionManager.attachWs(id, "owner-1", ownerWs);

    const guestWs = makeFakeWs();
    sessionManager.joinAsParticipant(id, guestWs, {
      userId: null,
      permissionLevel: "read-only",
      guestLabel: "Guest 1",
      shareId: "share-a",
    });
    const memberWs = makeFakeWs();
    sessionManager.joinAsParticipant(id, memberWs, {
      userId: "alice",
      permissionLevel: "read-only",
      shareId: "share-a",
    });

    const sentTypes = (ws: ReturnType<typeof makeFakeWs>) =>
      (ws.send as ReturnType<typeof vi.fn>).mock.calls.map(
        (call) => JSON.parse(call[0] as string).type,
      );
    expect(sentTypes(guestWs)).not.toContain("participants");
    expect(sentTypes(memberWs)).toContain("participants");
    expect(sessionManager.listShareGuests(id, "share-a")).toEqual([
      { label: "Guest 1" },
    ]);
    expect(sessionManager.listShareGuests(id, "share-b")).toEqual([]);

    sessionManager.destroySession(id);
  });

  it("setRoomShareControl makes only the controller read-write and never touches the owner", () => {
    const id = createConnectedSession();
    const ownerWs = makeFakeWs();
    sessionManager.attachWs(id, "owner-1", ownerWs);
    const aliceWs = makeFakeWs();
    const bobWs = makeFakeWs();
    const session = sessionManager.joinAsParticipant(id, aliceWs, {
      userId: "alice",
      permissionLevel: "read-only",
      shareId: "stage-share",
    })!;
    sessionManager.joinAsParticipant(id, bobWs, {
      userId: "bob",
      permissionLevel: "read-only",
      shareId: "stage-share",
    });

    sessionManager.setRoomShareControl(id, "stage-share", "alice");
    expect(
      sessionManager.getParticipantForWs(session, aliceWs)?.permissionLevel,
    ).toBe("read-write");
    expect(
      sessionManager.getParticipantForWs(session, bobWs)?.permissionLevel,
    ).toBe("read-only");
    expect(
      sessionManager.getParticipantForWs(session, ownerWs)?.permissionLevel,
    ).toBe("read-write");

    sessionManager.setRoomShareControl(id, "stage-share", null);
    expect(
      sessionManager.getParticipantForWs(session, aliceWs)?.permissionLevel,
    ).toBe("read-only");

    sessionManager.destroySession(id);
  });

  it("disconnectShareParticipants revokes only the selected share participants", () => {
    const id = createConnectedSession();
    const ownerWs = makeFakeWs();
    const aliceWs = makeFakeWs();
    const guestWs = makeFakeWs();
    sessionManager.attachWs(id, "owner-1", ownerWs);
    const session = sessionManager.joinAsParticipant(id, aliceWs, {
      userId: "alice",
      permissionLevel: "read-only",
      shareId: "stage-share",
    })!;
    sessionManager.joinAsParticipant(id, guestWs, {
      userId: null,
      permissionLevel: "read-only",
      shareId: "stage-share",
    });

    expect(
      sessionManager.disconnectShareParticipants(id, "stage-share", {
        userId: "alice",
        reason: "Removed",
      }),
    ).toBe(1);
    expect(sessionManager.getParticipantForWs(session, aliceWs)).toBeNull();
    expect(sessionManager.getParticipantForWs(session, guestWs)).not.toBeNull();
    expect(sessionManager.getParticipantForWs(session, ownerWs)?.isOwner).toBe(
      true,
    );
    expect(aliceWs.close).toHaveBeenCalledWith(1008, "Removed");

    sessionManager.destroySession(id);
  });

  it("joinAsParticipant returns null for a nonexistent or unconnected session", () => {
    expect(
      sessionManager.joinAsParticipant("does-not-exist", makeFakeWs(), {
        userId: null,
        permissionLevel: "read-only",
      }),
    ).toBeNull();
  });

  it("broadcast sends to all OPEN participant sockets and skips CLOSED ones", () => {
    const id = createConnectedSession();
    const ownerWs = makeFakeWs(WS_OPEN);
    sessionManager.attachWs(id, "owner-1", ownerWs);

    const openGuestWs = makeFakeWs(WS_OPEN);
    const closedGuestWs = makeFakeWs(WS_CLOSED);
    sessionManager.joinAsParticipant(id, openGuestWs, {
      userId: null,
      permissionLevel: "read-only",
    });
    sessionManager.joinAsParticipant(id, closedGuestWs, {
      userId: null,
      permissionLevel: "read-only",
    });

    sessionManager.broadcast(id, { type: "data", data: "hello" });

    expect(ownerWs.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "data", data: "hello" }),
    );
    expect(openGuestWs.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "data", data: "hello" }),
    );
    expect(closedGuestWs.send).not.toHaveBeenCalled();

    sessionManager.destroySession(id);
  });

  it("broadcast does not throw if a socket's send throws", () => {
    const id = createConnectedSession();
    const throwingWs = makeFakeWs(WS_OPEN);
    (throwingWs.send as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error("send failed");
    });
    sessionManager.attachWs(id, "owner-1", throwingWs);

    expect(() =>
      sessionManager.broadcast(id, { type: "data", data: "x" }),
    ).not.toThrow();

    sessionManager.destroySession(id);
  });

  it("broadcast is a no-op for a nonexistent session", () => {
    expect(() =>
      sessionManager.broadcast("does-not-exist", { type: "data" }),
    ).not.toThrow();
  });

  it("owner detach arms the idle timeout (existing behavior)", () => {
    vi.useFakeTimers();
    try {
      const id = createConnectedSession();
      const ownerWs = makeFakeWs();
      sessionManager.attachWs(id, "owner-1", ownerWs);

      sessionManager.detachWs(id);
      const session = sessionManager.getSession(id);
      expect(session?.detachTimeout).not.toBeNull();
      expect(session?.lastDetachedAt).not.toBeNull();

      sessionManager.destroySession(id);
    } finally {
      vi.useRealTimers();
    }
  });

  it("removeParticipant on a non-owner does not arm a timeout or destroy the session", () => {
    const id = createConnectedSession();
    const ownerWs = makeFakeWs();
    sessionManager.attachWs(id, "owner-1", ownerWs);

    const guestWs = makeFakeWs();
    sessionManager.joinAsParticipant(id, guestWs, {
      userId: null,
      permissionLevel: "read-write",
    });

    sessionManager.removeParticipant(id, guestWs);

    const session = sessionManager.getSession(id);
    expect(session).not.toBeNull();
    expect(session?.detachTimeout).toBeNull();
    expect(session?.participants.size).toBe(1);
    expect(sessionManager.getParticipantForWs(session!, guestWs)).toBeNull();
    expect(
      JSON.parse(
        (ownerWs.send as ReturnType<typeof vi.fn>).mock.lastCall![0] as string,
      ),
    ).toMatchObject({
      type: "participants",
      participants: [{ isOwner: true }],
    });

    sessionManager.destroySession(id);
  });

  it("removeParticipant is a no-op when the ws belongs to the owner", () => {
    const id = createConnectedSession();
    const ownerWs = makeFakeWs();
    sessionManager.attachWs(id, "owner-1", ownerWs);

    sessionManager.removeParticipant(id, ownerWs);

    const session = sessionManager.getSession(id);
    expect(session?.participants.size).toBe(1);
    expect(sessionManager.getParticipantForWs(session!, ownerWs)?.isOwner).toBe(
      true,
    );

    sessionManager.destroySession(id);
  });

  it("destroySession cleans up all participants, not just the owner", () => {
    const id = createConnectedSession();
    const ownerWs = makeFakeWs();
    sessionManager.attachWs(id, "owner-1", ownerWs);

    const guestWs = makeFakeWs();
    sessionManager.joinAsParticipant(id, guestWs, {
      userId: null,
      permissionLevel: "read-only",
    });

    sessionManager.destroySession(id);

    expect(guestWs.send).toHaveBeenCalled();
    expect(sessionManager.getSession(id)).toBeNull();
  });

  it("ownerEndSession notifies non-owner participants and destroys the session", () => {
    const id = createConnectedSession();
    const ownerWs = makeFakeWs();
    sessionManager.attachWs(id, "owner-1", ownerWs);

    const guestWs = makeFakeWs();
    sessionManager.joinAsParticipant(id, guestWs, {
      userId: null,
      permissionLevel: "read-write",
    });

    sessionManager.ownerEndSession(id, "owner ended the session");

    expect(guestWs.send).toHaveBeenCalledWith(
      JSON.stringify({
        type: "sessionTerminatedByOwner",
        reason: "owner ended the session",
      }),
    );
    expect(sessionManager.getSession(id)).toBeNull();
  });
});

describe("isMessageAllowedForParticipant", () => {
  it("allows any message type for the owner or when there is no participant", () => {
    expect(isMessageAllowedForParticipant(null, "connectToHost")).toBe(true);
    expect(
      isMessageAllowedForParticipant(
        { isOwner: true, permissionLevel: "read-write" },
        "resize",
      ),
    ).toBe(true);
  });

  it("drops input from a read-only participant", () => {
    expect(
      isMessageAllowedForParticipant(
        { isOwner: false, permissionLevel: "read-only" },
        "input",
      ),
    ).toBe(false);
  });

  it("allows input from a read-write non-owner participant", () => {
    expect(
      isMessageAllowedForParticipant(
        { isOwner: false, permissionLevel: "read-write" },
        "input",
      ),
    ).toBe(true);
  });

  it("allows ping and disconnect for any non-owner participant", () => {
    expect(
      isMessageAllowedForParticipant(
        { isOwner: false, permissionLevel: "read-only" },
        "ping",
      ),
    ).toBe(true);
    expect(
      isMessageAllowedForParticipant(
        { isOwner: false, permissionLevel: "read-only" },
        "disconnect",
      ),
    ).toBe(true);
  });

  it("blocks resize and auth/tmux message types for non-owner participants regardless of permission level", () => {
    for (const type of [
      "resize",
      "totp_response",
      "password_response",
      "tmux_attach",
      "tmux_detach",
      "get_cwd",
      "vault_start_auth",
      "opkssh_start_auth",
    ]) {
      expect(
        isMessageAllowedForParticipant(
          { isOwner: false, permissionLevel: "read-write" },
          type,
        ),
      ).toBe(false);
    }
  });
});

describe("TerminalSessionManager - backpressure", () => {
  it("pauses the shell while a viewer is backed up and resumes once it drains", () => {
    vi.useFakeTimers();
    try {
      const id = sessionManager.createSession("bp-user", 1, "host", 80, 24);
      sessionManager.getSession(id)!.isConnected = true;
      const ws = makeFakeWs() as unknown as { bufferedAmount: number };
      ws.bufferedAmount = 0;
      sessionManager.attachWs(id, "bp-user", ws as never);
      const stream = { pause: vi.fn(), resume: vi.fn() };

      sessionManager.applyBackpressure(id, stream as never);
      expect(stream.pause).not.toHaveBeenCalled();

      ws.bufferedAmount = 16 * 1024 * 1024;
      sessionManager.applyBackpressure(id, stream as never);
      sessionManager.applyBackpressure(id, stream as never);
      expect(stream.pause).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(200);
      expect(stream.resume).not.toHaveBeenCalled();

      ws.bufferedAmount = 0;
      vi.advanceTimersByTime(100);
      expect(stream.resume).toHaveBeenCalledTimes(1);

      sessionManager.destroySession(id);
    } finally {
      vi.useRealTimers();
    }
  });

  it("pauses the shell while an acking tab has not drawn its output (#135)", () => {
    vi.useFakeTimers();
    try {
      const id = sessionManager.createSession("flow-user", 1, "host", 80, 24);
      sessionManager.getSession(id)!.isConnected = true;
      const ws = makeFakeWs() as unknown as { bufferedAmount: number };
      ws.bufferedAmount = 0;
      sessionManager.attachWs(id, "flow-user", ws as never);
      sessionManager.enableFlowControl(ws as never);
      const stream = { pause: vi.fn(), resume: vi.fn() };
      const chunk = "y\n".repeat(64 * 1024);

      for (let i = 0; i < 9; i += 1) {
        sessionManager.broadcast(id, { type: "data", data: chunk });
        sessionManager.applyBackpressure(id, stream as never);
      }
      expect(stream.pause).toHaveBeenCalledTimes(1);

      sessionManager.ack(ws as never, chunk.length * 4);
      vi.advanceTimersByTime(200);
      expect(stream.resume).not.toHaveBeenCalled();

      sessionManager.ack(ws as never, chunk.length * 5);
      vi.advanceTimersByTime(100);
      expect(stream.resume).toHaveBeenCalledTimes(1);

      sessionManager.destroySession(id);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores draw counts for tabs that never asked for flow control", () => {
    const id = sessionManager.createSession("noflow-user", 1, "host", 80, 24);
    sessionManager.getSession(id)!.isConnected = true;
    const ws = makeFakeWs() as unknown as { bufferedAmount: number };
    ws.bufferedAmount = 0;
    sessionManager.attachWs(id, "noflow-user", ws as never);
    const stream = { pause: vi.fn(), resume: vi.fn() };
    const chunk = "y".repeat(2 * 1024 * 1024);
    sessionManager.broadcast(id, { type: "data", data: chunk });
    sessionManager.applyBackpressure(id, stream as never);
    expect(stream.pause).not.toHaveBeenCalled();
    sessionManager.destroySession(id);
  });

  it("stops holding the shell for a tab that went quiet", () => {
    vi.useFakeTimers();
    try {
      const id = sessionManager.createSession("stall-user", 1, "host", 80, 24);
      sessionManager.getSession(id)!.isConnected = true;
      const ws = makeFakeWs() as unknown as { bufferedAmount: number };
      ws.bufferedAmount = 0;
      sessionManager.attachWs(id, "stall-user", ws as never);
      sessionManager.enableFlowControl(ws as never);
      const stream = { pause: vi.fn(), resume: vi.fn() };
      sessionManager.broadcast(id, {
        type: "data",
        data: "y".repeat(2 * 1024 * 1024),
      });
      sessionManager.applyBackpressure(id, stream as never);
      expect(stream.pause).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(61_000);
      expect(stream.resume).toHaveBeenCalledTimes(1);
      sessionManager.destroySession(id);
    } finally {
      vi.useRealTimers();
    }
  });
});
