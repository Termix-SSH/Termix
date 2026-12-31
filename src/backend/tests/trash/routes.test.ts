import express, { type RequestHandler } from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const trash = vi.hoisted(() => ({
  days: 30,
  list: vi.fn(async (..._args: unknown[]) => [] as unknown[]),
  restore: vi.fn(),
  purge: vi.fn(),
  expire: vi.fn(async () => []),
  saved: [] as unknown[],
  audits: [] as Array<Record<string, unknown>>,
  blocked: false,
}));

vi.mock("../../trash/trash.js", () => ({
  MAX_TRASH_DAYS: 365,
  TRASH_DAYS_SETTING: "trash_days",
  trashDays: () => trash.days,
  listTrash: trash.list,
  restoreFromTrash: trash.restore,
  purgeTrash: trash.purge,
  expireTrash: trash.expire,
}));
vi.mock("../../audit/audit-logger.js", () => ({
  logAudit: async (entry: Record<string, unknown>) => {
    trash.audits.push(entry);
  },
  auditSettingChange: async (_req: unknown, key: string, value: unknown) => {
    trash.audits.push({ action: "update_setting", key, value });
  },
  getAuditUsername: async () => "luke",
  getRequestMeta: () => ({ ipAddress: "127.0.0.1", userAgent: "test" }),
}));
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentSettingsRepository: () => ({
    set: async (...args: unknown[]) => {
      trash.saved.push(args);
    },
  }),
}));
vi.mock("../../hosts/locks.js", () => ({
  manualCreateBlockedBy: () => (trash.blocked ? "source" : null),
  requireManualCreate: (_req: unknown, res: express.Response) =>
    res.status(423).json({ error: "locked" }),
}));

const { registerTrashRoutes, readDeleteMode } =
  await import("../../trash/routes.js");
const { registerTrashSettingRoutes } =
  await import("../../trash/setting-routes.js");
const { TrashRestoreError } = await import("../../trash/restore.js");

const pass: RequestHandler = (_req, _res, next) => next();
const signedIn: RequestHandler = (req, _res, next) => {
  (req as unknown as { userId: string }).userId = "u1";
  next();
};

const app = express();
app.use(express.json());
const hosts = express.Router();
registerTrashSettingRoutes(hosts, signedIn, pass);
registerTrashRoutes(hosts, {
  kinds: ["host", "folder"],
  authenticateJWT: signedIn,
  requireDataAccess: pass,
  requireView: pass,
  requireCreate: pass,
  requireDelete: pass,
});
app.use("/host", hosts);

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(trash, { days: 30, saved: [], audits: [], blocked: false });
});

describe("the trash routes", () => {
  it("list the caller's own things", async () => {
    trash.list.mockResolvedValueOnce([{ id: 1, name: "web" }]);
    const res = await request(app).get("/host/trash");
    expect(res.body).toEqual({ days: 30, items: [{ id: 1, name: "web" }] });
    expect(trash.list).toHaveBeenCalledWith("u1", ["host", "folder"]);
  });

  it("restore and write it down", async () => {
    const result = {
      kind: "host",
      name: "web",
      recordId: 4,
      hosts: [4],
      notes: ["shares"],
    };
    trash.restore.mockResolvedValueOnce(result);
    const res = await request(app).post("/host/trash/9/restore");
    expect(res.body).toEqual(result);
    expect(trash.restore).toHaveBeenCalledWith("u1", 9, ["host", "folder"]);
    expect(trash.audits).toMatchObject([
      { action: "restore_host", resourceId: "4", resourceName: "web" },
    ]);
  });

  it("say why a restore did not work", async () => {
    expect((await request(app).post("/host/trash/x/restore")).status).toBe(400);
    trash.restore.mockResolvedValueOnce(null);
    expect((await request(app).post("/host/trash/9/restore")).status).toBe(404);
    trash.restore.mockRejectedValueOnce(new TrashRestoreError("id_taken"));
    expect((await request(app).post("/host/trash/9/restore")).status).toBe(409);
    trash.restore.mockRejectedValueOnce(new Error("secret detail"));
    const res = await request(app).post("/host/trash/9/restore");
    expect(res.status).toBe(500);
    expect(res.text).not.toContain("secret detail");
    expect(trash.audits).toEqual([]);
  });

  it("do not add hosts where a source manages them", async () => {
    trash.blocked = true;
    expect((await request(app).post("/host/trash/9/restore")).status).toBe(423);
    expect(trash.restore).not.toHaveBeenCalled();
  });

  it("delete some or all for good and write each down", async () => {
    trash.purge.mockResolvedValue([
      { kind: "host", name: "a", deletedAt: "x", recordId: 1 },
      { kind: "folder", name: "b", deletedAt: "x", recordId: null },
    ]);
    const some = await request(app).delete("/host/trash?ids=3,4");
    expect(some.body).toEqual({ deleted: 2 });
    expect(trash.purge).toHaveBeenLastCalledWith(
      "u1",
      ["host", "folder"],
      [3, 4],
    );
    expect(trash.audits.map((entry) => entry.action)).toEqual([
      "purge_host",
      "purge_folder",
    ]);
    await request(app).delete("/host/trash");
    expect(trash.purge).toHaveBeenLastCalledWith(
      "u1",
      ["host", "folder"],
      undefined,
    );
  });

  it("never take a bad list for all of it", async () => {
    for (const query of ["ids=", "ids=1,x", "ids=0", "ids=1&ids=2"]) {
      const res = await request(app).delete(`/host/trash?${query}`);
      expect(res.status, query).toBe(400);
    }
    expect(trash.purge).not.toHaveBeenCalled();
  });
});

describe("the trash setting", () => {
  it("is saved, logged and applied at once", async () => {
    const res = await request(app)
      .put("/host/trash/settings")
      .send({ days: 7 });
    expect(res.body).toEqual({ days: 7, max: 365 });
    expect(trash.saved).toEqual([["trash_days", "7"]]);
    expect(trash.audits).toHaveLength(1);
    expect(trash.expire).toHaveBeenCalled();
  });

  it.each([-1, 366, 1.5, "7", null])("refuses %s", async (days) => {
    const res = await request(app).put("/host/trash/settings").send({ days });
    expect(res.status).toBe(400);
    expect(trash.saved).toEqual([]);
  });
});

describe("a delete", () => {
  it("is for good only when asked in so many words", () => {
    const mode = (query: Record<string, unknown>) =>
      readDeleteMode({ query } as unknown as express.Request);
    expect(mode({ forGood: "true" })).toBe("forGood");
    expect(mode({ forGood: "1" })).toBe("trash");
    expect(mode({})).toBe("trash");
  });
});
