import type { Express, Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginContext } from "../../../plugins/sdk/backend.js";
import { registerFileOperationRoutes } from "../../../features/file-manager/operation-routes.js";
import type { SSHSession } from "../../../features/file-manager/session.js";
import { sessionsOf } from "./fake-sessions.js";

const m = vi.hoisted(() => ({
  execBuffer: vi.fn(),
  alive: vi.fn(async () => {}),
  SessionLostError: class extends Error {},
  moveMany: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("../../../features/file-manager/session.js", () => ({
  execBuffer: m.execBuffer,
  execChannel: vi.fn(),
  execWithSudo: vi.fn(),
  getSessionSftp: vi.fn(async () => ({})),
  ensureSessionAlive: m.alive,
  markSessionLost: vi.fn(),
  SessionLostError: m.SessionLostError,
  SftpTimeoutError: class extends Error {},
}));
vi.mock("../../../features/file-manager/trash-service.js", () => ({
  emptyTrash: vi.fn(),
  listTrash: vi.fn(async () => []),
  moveToTrash: vi.fn(),
  moveManyToTrash: m.moveMany,
  permanentlyDeleteTrashItem: vi.fn(),
  restoreTrashItem: vi.fn(),
}));
vi.mock("../../../features/file-manager/permanent-delete.js", () => ({
  removePermanently: m.remove,
}));

type Handler = (req: Request, res: Response) => Promise<void>;

function setup(owned = true) {
  const routes = new Map<string, Handler>();
  const app = {
    get: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    post: (p: string, h: Handler) => routes.set(p, h),
  } as unknown as Express;
  registerFileOperationRoutes(app, {
    ctx: {
      currentActor: () => "u",
      log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
      settings: { get: vi.fn() },
      rbac: { has: vi.fn() },
    } as unknown as PluginContext,
    sshSessions: sessionsOf(
      { s: { isConnected: true, userId: "u" } as SSHSession },
      () => owned,
    ),
  });
  return (route: string, body: Record<string, unknown>) =>
    new Promise<{ status: number; body: Record<string, unknown> }>(
      (resolve) => {
        let status = 200;
        const res = {
          status(c: number) {
            status = c;
            return res;
          },
          json(b: Record<string, unknown>) {
            resolve({ status, body: b });
          },
        };
        void routes.get(route)!(
          { body, query: {} } as unknown as Request,
          res as unknown as Response,
        );
      },
    );
}

describe("POST /deleteItems", () => {
  beforeEach(() => {
    m.moveMany.mockReset();
    m.remove.mockReset();
  });

  it.each([
    [{ sessionId: "s", paths: [] }],
    [{ sessionId: "s", paths: [1] }],
    [{ sessionId: "s", paths: [""] }],
    [{ sessionId: "s", paths: Array(501).fill("/a") }],
    [{ sessionId: "s" }],
  ])("rejects bad paths %j", async (body) => {
    expect((await setup()("/deleteItems", body)).status).toBe(400);
  });

  it("rejects unknown and foreign sessions", async () => {
    expect(
      (await setup()("/deleteItems", { sessionId: "x", paths: ["/a"] })).status,
    ).toBe(400);
    expect(
      (await setup(false)("/deleteItems", { sessionId: "s", paths: ["/a"] }))
        .status,
    ).toBe(400);
  });

  it("dedupes paths and returns per-path results", async () => {
    const results = [{ path: "/a" }, { path: "/b", error: "nope" }];
    m.moveMany.mockResolvedValue(results);
    const out = await setup()("/deleteItems", {
      sessionId: "s",
      paths: ["/a", "/b", "/a"],
    });
    expect(m.moveMany.mock.calls[0][1]).toEqual(["/a", "/b"]);
    expect(out.body.results).toEqual(results);
  });

  it("uses permanent removal only when permanent is true", async () => {
    m.remove.mockResolvedValue([{ path: "/a" }]);
    const call = setup();
    await call("/deleteItems", {
      sessionId: "s",
      paths: ["/a"],
      permanent: true,
    });
    expect(m.remove).toHaveBeenCalledTimes(1);
    expect(m.moveMany).not.toHaveBeenCalled();
  });

  it("reports an unavailable trash as 409", async () => {
    m.moveMany.mockRejectedValue(new Error("no trash"));
    const out = await setup()("/deleteItems", {
      sessionId: "s",
      paths: ["/a"],
    });
    expect(out.status).toBe(409);
    expect(out.body.trashUnavailable).toBe(true);
  });

  it("stops queued items after /deleteItems/cancel for that opId only", async () => {
    let stop: () => boolean = () => false;
    m.moveMany.mockImplementation(async (_s, _p, _c, shouldStop) => {
      stop = shouldStop;
      return [];
    });
    const call = setup();
    await call("/deleteItems", { sessionId: "s", paths: ["/a"], opId: "op1" });
    expect(stop()).toBe(false);
    expect((await call("/deleteItems/cancel", { sessionId: "s" })).status).toBe(
      400,
    );
    await call("/deleteItems/cancel", { sessionId: "s", opId: "op1" });
    expect(stop()).toBe(true);
    await call("/deleteItems", { sessionId: "s", paths: ["/a"], opId: "op2" });
    expect(stop()).toBe(false);
  });

  it("answers with a lost connection instead of hanging on a dead session", async () => {
    m.alive.mockRejectedValueOnce(new m.SessionLostError());
    const call = setup();
    const response = await call("/deleteItems", {
      sessionId: "s",
      paths: ["/a"],
    });
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ disconnected: true });
    expect(m.moveMany).not.toHaveBeenCalled();
  });
});

describe("same host transfer plan", () => {
  const item = {
    source: "/docs/-it's 日本.txt",
    name: "new file.txt",
    overwrite: false,
  };
  const body = {
    sessionId: "s",
    operation: "copy",
    directory: "/out",
    items: [item],
  };
  it("checks the session and the final name before starting", async () => {
    expect((await setup(false)("/transferItems", body)).status).toBe(400);
    expect(
      (
        await setup()("/transferItems", {
          ...body,
          items: [{ ...item, name: ".." }],
        })
      ).status,
    ).toBe(400);
  });
  it("returns results for partial copies in plan order", async () => {
    m.execBuffer
      .mockResolvedValueOnce({ code: 0, stdout: Buffer.from("COPY_SUCCESS") })
      .mockRejectedValueOnce(new Error("copy failed"));
    const result = await setup()("/transferItems", {
      ...body,
      items: [item, { ...item, name: "other" }],
    });
    expect(result.body.results).toEqual([true, false]);
  });
});
