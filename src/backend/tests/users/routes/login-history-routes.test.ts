import express, { type RequestHandler } from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  userId: "viewer",
  canManageSessions: false,
}));

vi.mock("../../../auth/user-admin-access.js", () => ({
  SESSIONS_MANAGE: "admin.sessions.manage",
  actorHas: async (_id: string, permission: string) =>
    permission === "admin.sessions.manage" && state.canManageSessions,
  canManageAccount: async () => false,
}));
vi.mock("../../../auth/auth-manager.js", () => ({ AuthManager: {} }));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentUserRepository: () => ({
    findById: async (id: string) =>
      ["viewer", "alice"].includes(id) ? { id, username: id } : null,
    listByIds: async (ids: string[]) => ids.map((id) => ({ id, username: id })),
  }),
  createCurrentLoginHistoryRepository: () => ({
    listByUserId: async (userId: string) => [
      { id: 1, userId, success: true, ipAddress: `ip-of-${userId}` },
    ],
  }),
}));

const { registerUserSessionRoutes } =
  await import("../../../users/routes/user-session-routes.js");

let server: Server;
let base: string;

beforeEach(async () => {
  state.canManageSessions = false;
  const signedIn: RequestHandler = (req, _res, next) => {
    (req as unknown as { userId: string }).userId = state.userId;
    next();
  };
  const router = express.Router();
  registerUserSessionRoutes(router, {
    authenticateJWT: signedIn,
    authManager: {
      getAllSessions: async () => [
        { id: "s1", userId: "alice" },
        { id: "s2", userId: "viewer" },
      ],
      getUserSessions: async (userId: string) => [{ id: "one", userId }],
    } as never,
  });
  const app = express().use("/users", router);
  server = await new Promise((done) => {
    const started = app.listen(0, "127.0.0.1", () => done(started));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/users`;
});
afterEach(() => new Promise((done) => server.close(done)));

describe("login history routes", () => {
  it("shows people their own sign ins", async () => {
    const res = await fetch(`${base}/me/login-history`);
    expect(await res.json()).toEqual({
      entries: [{ id: 1, success: true, ipAddress: "ip-of-viewer" }],
    });
  });

  it("keeps other people's sign ins for session admins", async () => {
    for (const user of ["alice", "nobody"]) {
      const refused = await fetch(`${base}/admin/${user}/login-history`);
      expect(refused.status).toBe(403);
    }
    state.canManageSessions = true;
    const res = await fetch(`${base}/admin/alice/login-history`);
    expect((await res.json()).entries[0].ipAddress).toBe("ip-of-alice");
    const missing = await fetch(`${base}/admin/nobody/login-history`);
    expect(missing.status).toBe(404);
  });
});

describe("the session list", () => {
  const owners = async (query = "") => {
    const res = await fetch(`${base}/sessions${query}`);
    return (await res.json()).sessions.map(
      (session: { userId: string }) => session.userId,
    );
  };

  it("gives a session admin everyone's, or one account's", async () => {
    state.canManageSessions = true;
    expect(await owners()).toEqual(["alice", "viewer"]);
    expect(await owners("?userId=alice")).toEqual(["alice"]);
  });

  it("gives anyone else only their own, whoever they ask for", async () => {
    expect(await owners()).toEqual(["viewer"]);
    expect(await owners("?userId=alice")).toEqual(["viewer"]);
  });
});
