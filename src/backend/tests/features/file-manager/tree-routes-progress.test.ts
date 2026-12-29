import type { Express, Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerTreeRoutes } from "../../../features/file-manager/tree-routes.js";
import type { SSHSession } from "../../../features/file-manager/session.js";
import { sessionsOf } from "./fake-sessions.js";

const m = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock("../../../jobs/jobs.js", () => ({
  jobs: {
    start: () => ({
      update: m.update,
      fail: vi.fn(),
      done: vi.fn(),
      stopped: vi.fn(),
    }),
  },
}));
vi.mock("../../../features/file-manager/host-access.js", () => ({
  allowedOnHost: vi.fn(async () => true),
}));
vi.mock("../../../features/file-manager/run-script.js", () => ({
  NoShellError: class extends Error {},
  runStreamScript: vi.fn(
    async (
      _session: unknown,
      _script: unknown,
      options: { onData: (chunk: Buffer) => boolean },
    ) => {
      options.onData(Buffer.from("DONE 3\nEND\n"));
    },
  ),
}));

type Handler = (req: Request, res: Response) => Promise<unknown>;

function changeTree(body: Record<string, unknown>) {
  const routes = new Map<string, Handler>();
  const app = {
    get: vi.fn(),
    post: (path: string, handler: Handler) => routes.set(path, handler),
  } as unknown as Express;
  registerTreeRoutes(app, {
    ctx: {
      currentActor: () => "u",
      log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
    },
    sshSessions: sessionsOf({
      s: {
        isConnected: true,
        userId: "u",
        hostId: 1,
        activeOperations: 0,
      } as SSHSession,
    }),
  } as unknown as Parameters<typeof registerTreeRoutes>[1]);
  return new Promise<unknown>((resolve) => {
    const res = {
      status: () => res,
      json: resolve,
      on: vi.fn(),
      writableEnded: false,
    };
    void routes.get("/changeTree")!(
      {
        body: { sessionId: "s", path: "/srv/data", mode: "755", ...body },
        query: {},
      } as unknown as Request,
      res as unknown as Response,
    );
  });
}

describe("folder change job progress", () => {
  beforeEach(() => m.update.mockClear());

  it("counts against the total the browser sent", async () => {
    await changeTree({ recursive: true, total: 6 });
    expect(m.update).toHaveBeenCalledWith({
      progress: { done: 3, total: 6, unit: "items" },
      percent: 50,
    });
  });

  it("sends no progress line when nothing was counted", async () => {
    await changeTree({ recursive: true });
    expect(m.update).toHaveBeenCalledWith({ progress: null, percent: null });
  });
});
