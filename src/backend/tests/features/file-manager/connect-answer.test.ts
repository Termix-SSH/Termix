import { EventEmitter } from "node:events";
import type { Express, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { registerConnectAnswerRoutes } from "../../../features/file-manager/connect-answer-routes.js";
import { createSessionStore } from "../../../features/file-manager/session-store.js";
import type { FeatureContext } from "../../../features/types.js";

vi.mock("../../../features/file-manager/detached.js", () => ({
  runDetached: (run: () => Promise<void>) => run(),
}));

function setup(actor = "user-1") {
  const record = vi.fn().mockResolvedValue(undefined);
  const disposables = new Set<() => unknown>();
  const ctx = {
    currentActor: () => actor,
    asUser: (_id: string, run: () => Promise<void>) => run(),
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    audit: { record },
    hosts: { get: async () => null, recordActivity: vi.fn() },
    disposables,
  } as unknown as FeatureContext;
  const store = createSessionStore(ctx);
  const routes = new Map<string, (req: Request, res: Response) => void>();
  registerConnectAnswerRoutes(
    {
      post: (path: string, run: (req: Request, res: Response) => void) =>
        routes.set(path, run),
    } as unknown as Express,
    ctx,
    store,
  );
  const client = Object.assign(new EventEmitter(), {
    sftp: vi.fn((done: (error: Error) => void) => done(new Error("no sftp"))),
    end: vi.fn(),
  });
  const finish = vi.fn();
  store.pendingTOTPSessions.s = {
    client: client as never,
    finish,
    config: {},
    createdAt: Date.now(),
    sessionId: "s",
    userId: "user-1",
    hostId: 7,
    ip: "10.0.0.1",
    port: 22,
    username: "root",
    prompts: [
      { prompt: "Password:", echo: false },
      { prompt: "Code:", echo: false },
    ],
    totpPromptIndex: 1,
    resolvedPassword: "saved-login",
  };
  const post = (path: string, body: Record<string, unknown>) => {
    const answer = { status: 200, body: undefined as unknown };
    const res = {
      status(code: number) {
        answer.status = code;
        return res;
      },
      json: (value: unknown) => (answer.body = value),
    };
    routes.get(path)!({ body } as Request, res as unknown as Response);
    return answer;
  };
  return {
    store,
    client,
    finish,
    record,
    post,
    close: () => disposables.forEach((dispose) => dispose()),
  };
}

describe("finishing a login that waits for an answer", () => {
  it("answers each prompt, opens the session and records it in the audit log", () => {
    const { store, client, finish, record, post, close } = setup();
    const answer = post("/connect-totp", { sessionId: "s", totpCode: "123" });
    expect(finish).toHaveBeenCalledWith(["saved-login", "123"]);
    client.emit("ready");
    expect(answer.body).toMatchObject({ status: "success" });
    expect(store.sshSessions.s).toMatchObject({
      isConnected: true,
      userId: "user-1",
      hostId: 7,
    });
    expect(store.pendingTOTPSessions.s).toBeUndefined();
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "file_manager_connect",
        resourceId: "7",
      }),
    );
    close();
  });

  it("says so when the host refuses the code, and leaves no session", () => {
    const { store, client, post, close } = setup();
    const answer = post("/connect-totp", { sessionId: "s", totpCode: "000" });
    client.emit("error", new Error("All configured methods failed"));
    expect(answer.status).toBe(401);
    expect(store.sshSessions.s).toBeUndefined();
    expect(store.pendingTOTPSessions.s).toBeUndefined();
    close();
  });

  it("refuses someone else's login and one that is not a browser sign-in", () => {
    const other = setup("user-2");
    expect(
      other.post("/connect-totp", { sessionId: "s", totpCode: "1" }).status,
    ).toBe(403);
    other.close();
    const mine = setup();
    expect(
      mine.post("/connect-browser-sign-in", { sessionId: "s" }).status,
    ).toBe(400);
    expect(mine.finish).not.toHaveBeenCalled();
    mine.close();
  });
});
