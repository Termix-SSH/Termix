/** An event stream ends with the login that opened it, like a socket does. */

import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  endApiKeySockets,
  endUserSocketSessions,
} from "../../auth/open-sockets.js";
import {
  bindStream,
  resetSocketSessions,
  setSocketSessionStore,
  sweepSocketSessions,
} from "../../auth/socket-sessions.js";
import { createAlertStream } from "../../features/alerts/stream.js";
import { createUserEvents } from "../../http/user-events.js";

const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
let sessions: Record<string, { userId: string; idleTimeout?: number }>;
let usableKeys: string[];
const revoked: string[] = [];

beforeEach(() => {
  resetSocketSessions();
  sessions = { s1: { userId: "u1" }, s2: { userId: "u1" } };
  usableKeys = ["k1"];
  revoked.length = 0;
  setSocketSessionStore({
    findSessions: async (ids) =>
      ids
        .filter((id) => sessions[id])
        .map((id) => ({
          id,
          userId: sessions[id].userId,
          idleTimeout: sessions[id].idleTimeout ?? null,
          expiresAt: iso(3_600_000),
          lastActiveAt: iso(-60_000),
          restriction: null,
        })),
    touch: async () => {},
    extend: async () => {},
    revoke: async (id) => revoked.push(id),
    apiKeyUsable: async (keyId) => usableKeys.includes(keyId),
  });
});
afterEach(resetSocketSessions);

class FakeResponse extends EventEmitter {
  ended = false;
  end() {
    this.ended = true;
    this.emit("close");
  }
  writableLength = 0;
  writeHead() {}
  write() {}
}

function request(caller: object) {
  return Object.assign(new EventEmitter(), {
    headers: {},
    socket: { remoteAddress: "192.0.2.1" },
    ...caller,
  }) as unknown as Request;
}

function open(caller: object) {
  const res = new FakeResponse();
  bindStream(request(caller), res as unknown as Response);
  return res;
}

describe("GHSA-q52v-gvh7-65gp streams end with their login", () => {
  it("ends every stream of a user at once, but the kept session's", () => {
    const first = open({ userId: "u1", sessionId: "s1" });
    const kept = open({ userId: "u1", sessionId: "s2" });
    const byKey = open({ userId: "u1", apiKeyId: "k1" });
    const other = open({ userId: "u2", sessionId: "s3" });
    endUserSocketSessions("u1", "s2");
    expect([first, kept, byKey, other].map((res) => res.ended)).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });

  it("covers the alerts stream", async () => {
    const res = new FakeResponse();
    const stream = createAlertStream(createUserEvents());
    await stream.open(
      request({ userId: "u1", sessionId: "s1" }),
      res as unknown as Response,
      "u1",
      {},
    );
    endUserSocketSessions("u1");
    expect(res.ended).toBe(true);
  });

  it("ends the stream of an API key with the key", async () => {
    const deleted = open({ userId: "u1", apiKeyId: "k1" });
    endApiKeySockets("k1");
    expect(deleted.ended).toBe(true);

    const expired = open({ userId: "u1", apiKeyId: "k1" });
    await sweepSocketSessions();
    expect(expired.ended).toBe(false);
    usableKeys = [];
    await sweepSocketSessions();
    expect(expired.ended).toBe(true);
  });

  it("notices a session that is gone or idle", async () => {
    const gone = open({ userId: "u1", sessionId: "s1" });
    const idle = open({ userId: "u1", sessionId: "s2" });
    await sweepSocketSessions();
    expect(gone.ended || idle.ended).toBe(false);
    delete sessions.s1;
    sessions.s2.idleTimeout = 30;
    await sweepSocketSessions();
    expect(gone.ended && idle.ended).toBe(true);
    expect(revoked).toEqual(["s2"]);
  });

  it("goes by the admin's own session while they act as someone", async () => {
    const res = open({
      userId: "u9",
      actingAdminUserId: "u1",
      sessionId: "s1",
    });
    await sweepSocketSessions();
    expect(res.ended).toBe(false);
    endUserSocketSessions("u1");
    expect(res.ended).toBe(true);
  });
});
