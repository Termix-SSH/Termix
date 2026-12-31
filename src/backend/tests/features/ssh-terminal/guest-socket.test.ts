/**
 * Someone watching a shared session only ever sees that session, and types
 * into it only while the share says so. Runs the real session manager and
 * the real visits, only the share itself is made up.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createVisits,
  type Visits,
} from "../../../features/session-sharing/visits.js";
import type { ShareRow } from "../../../features/session-sharing/repository.js";
import { TerminalSessionManager } from "../../../features/ssh-terminal/session-manager.js";
import { createTerminalSocket } from "../../../features/ssh-terminal/terminal-socket.js";
import { FakeSocket } from "./socket-fakes.js";

const log = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  success: vi.fn(),
};

let cleanup: Array<() => void> = [];
afterEach(() => {
  cleanup.forEach((fn) => fn());
  cleanup = [];
});

function setup(patch: Partial<ShareRow> = {}) {
  const written: string[] = [];
  const sessions = new TerminalSessionManager({
    log,
    getTimeoutMinutes: () => 30,
    record: vi.fn() as never,
  });
  const newSession = () => {
    const id = sessions.createSession(
      "owner",
      1,
      "web-01",
      80,
      24,
      undefined,
      false,
    );
    const session = sessions.getSession(id)!;
    session.isConnected = true;
    session.sshStream = {
      write: (chunk: Buffer) => written.push(chunk.toString()),
      end: () => {},
    } as never;
    return id;
  };
  const shared = newSession();
  const other = newSession();
  const share = {
    id: "share-1",
    sessionId: shared,
    protocol: "ssh",
    ownerUserId: "owner",
    permissionLevel: "read-only",
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    ...patch,
  } as ShareRow;
  const visits: Visits = createVisits({
    repository: {
      findActiveById: async (id) => (id === share.id ? share : null),
      recordJoin: async () => {},
    },
    allowed: async () => true,
    onJoin: () => {},
    log,
  });
  const terminal = createTerminalSocket({
    ctx: {} as never,
    log: log as never,
    sessionManager: sessions,
    getTmux: async () => null,
    admitViewer: visits.admit,
  });
  cleanup.push(() => {
    visits.closeAll();
    terminal.closeAll();
    sessions.destroyAll();
  });
  const open = async (
    ticket = visits.issue(share.id, { userId: null, label: "Guest" }),
    userId = "",
  ) => {
    const ws = new FakeSocket();
    await terminal.handleConnection({
      socket: ws,
      request: { url: `/terminal?shareToken=${ticket}`, headers: {} },
      userId,
      clientIp: "10.0.0.1",
      requestOrigin: "",
      isDataUnlocked: () => false,
    } as never);
    return ws;
  };
  return { sessions, visits, share, shared, other, written, open };
}

const types = (ws: FakeSocket) => ws.messages().map((m) => m.type);

describe("a guest in a shared terminal", () => {
  it("sees the screen so far, then what comes", async () => {
    const { sessions, shared, open } = setup();
    sessions.bufferOutput(shared, "$ uptime");
    const ws = await open();
    expect(types(ws)).toEqual(["resized", "data", "connected"]);
    sessions.broadcast(shared, { type: "data", data: "up 3 days" });
    expect(ws.messages().at(-1)).toEqual({ type: "data", data: "up 3 days" });
  });

  it("sees nothing of the owner's other sessions", async () => {
    const { sessions, other, open } = setup();
    const ws = await open();
    const before = ws.sent.length;
    sessions.broadcast(other, { type: "data", data: "secret" });
    for (const message of ["attachSession", "resize", "getSessions"]) {
      ws.message(message, { sessionId: other, cols: 1, rows: 1 });
    }
    expect(ws.sent).toHaveLength(before);
  });

  it("cannot type into a view only session, before or after leaving", async () => {
    const { written, open } = setup();
    const ws = await open();
    ws.message("input", "id\n");
    ws.message("disconnect");
    ws.message("input", "id\n");
    expect(written).toEqual([]);
    expect(ws.closedWith).toBe(1000);
  });

  it("types while in control and stops when it leaves", async () => {
    const { written, open } = setup({ permissionLevel: "read-write" });
    const ws = await open();
    ws.message("input", "ls\n");
    ws.message("disconnect");
    ws.message("input", "whoami\n");
    expect(written).toEqual(["ls\n"]);
  });

  it("only watches when the share says anything but control", async () => {
    const { written, open } = setup({ permissionLevel: "odd" as never });
    const ws = await open();
    ws.message("input", "id\n");
    expect(written).toEqual([]);
  });

  it("is cut off at once when the share ends, and the owner is not", async () => {
    const { sessions, visits, shared, written, open } = setup({
      permissionLevel: "read-write",
    });
    const owner = new FakeSocket();
    sessions.attachWs(shared, "owner", owner as never);
    const ws = await open();
    visits.end("share-1");
    expect(ws.closedWith).toBe(1008);
    const seen = ws.sent.length;
    ws.message("input", "id\n");
    sessions.broadcast(shared, { type: "data", data: "later" });
    expect(written).toEqual([]);
    expect(ws.sent).toHaveLength(seen);
    expect(owner.closedWith).toBeNull();
    expect(sessions.getSession(shared)).not.toBeNull();
  });

  it("is cut off when the session ends", async () => {
    const { sessions, visits, shared, open } = setup();
    const ws = await open();
    expect(visits.viewers("share-1")).toHaveLength(1);
    sessions.destroySession(shared);
    expect(ws.closedWith).not.toBeNull();
    expect(visits.viewers("share-1")).toHaveLength(0);
  });

  it("gets in once per ticket, and not with a made up one", async () => {
    const { visits, open } = setup();
    const ticket = visits.issue("share-1", { userId: null, label: "Guest" });
    expect((await open(ticket)).closedWith).toBeNull();
    for (const bad of [ticket, "", "share-1"]) {
      const ws = await open(bad);
      expect(ws.closedWith).toBe(1008);
      expect(ws.sent).toEqual([]);
    }
    // A signed in user with a bad ticket does not fall back to a normal tab.
    expect((await open("nope", "owner")).closedWith).toBe(1008);
  });

  it("does not open a remote desktop share here", async () => {
    const { visits, open } = setup({ protocol: "rdp" });
    const ws = await open();
    expect(ws.closedWith).toBe(1008);
    expect(visits.viewers("share-1")).toHaveLength(0);
  });
});
