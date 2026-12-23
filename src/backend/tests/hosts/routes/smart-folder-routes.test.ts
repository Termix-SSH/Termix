import { beforeEach, describe, expect, it, vi } from "vitest";
import express, { type RequestHandler } from "express";
import request from "supertest";

const state = vi.hoisted(() => ({
  folders: [] as Array<{
    id: number;
    userId: string;
    syncId: string;
    name: string;
    rules: string;
  }>,
  records: [] as Array<[string, number, Record<string, unknown>]>,
  access: true,
}));

vi.mock("../../../logging/logger.js", () => ({
  databaseLogger: { error: vi.fn() },
}));
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      canAccessHost: async () => ({ hasAccess: state.access }),
    }),
  },
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentSmartFolderRepository: () => ({
    listByUserId: async (userId: string) =>
      state.folders.filter((folder) => folder.userId === userId),
    create: async (
      userId: string,
      values: { name: string; rules: string },
    ) => {
      const row = {
        id: state.folders.length + 1,
        userId,
        syncId: "s",
        ...values,
      };
      state.folders.push(row);
      return row;
    },
    update: async () => null,
    delete: async (userId: string, id: number) =>
      state.folders.some((f) => f.userId === userId && f.id === id),
  }),
  createCurrentHostUsageRepository: () => ({
    listByUserId: async () => [],
    record: async (
      userId: string,
      hostId: number,
      values: Record<string, unknown>,
    ) => {
      state.records.push([userId, hostId, values]);
    },
  }),
}));

const { registerSmartFolderRoutes } =
  await import("../../../hosts/routes/smart-folder-routes.js");

const pass: RequestHandler = (req, _res, next) => {
  (req as unknown as { userId: string }).userId = "me";
  next();
};

function app() {
  const router = express.Router();
  registerSmartFolderRoutes(router, pass, pass);
  const server = express();
  server.use(express.json());
  server.use("/host", router);
  return server;
}

const rules = { match: "all", rules: [{ field: "tag", values: ["prod"] }] };

beforeEach(() => {
  state.folders = [];
  state.records = [];
  state.access = true;
});

describe("smart folder routes", () => {
  it("saves a folder and lists it with its rules", async () => {
    const server = app();
    const saved = await request(server)
      .post("/host/smart-folders")
      .send({ name: " Prod ", rules });
    expect(saved.body).toEqual({ id: 1, syncId: "s", name: "Prod", rules });
    const list = await request(server).get("/host/smart-folders");
    expect(list.body).toEqual([saved.body]);
  });

  it("refuses bad rules and a folder that is not there", async () => {
    const server = app();
    await request(server)
      .post("/host/smart-folders")
      .send({ name: "x", rules: { match: "all", rules: [] } })
      .expect(400);
    await request(server)
      .put("/host/smart-folders/9")
      .send({ name: "x", rules })
      .expect(404);
    await request(server).delete("/host/smart-folders/9").expect(404);
  });

  it("records use of a host the caller can reach", async () => {
    await request(app())
      .put("/host/usage/4")
      .send({ used: true, os: "Debian GNU/Linux" })
      .expect(200);
    expect(state.records).toEqual([
      [
        "me",
        4,
        { lastUsedAt: expect.any(String), os: "Debian GNU/Linux" },
      ],
    ]);
  });

  it("records nothing for a host the caller cannot reach", async () => {
    state.access = false;
    await request(app()).put("/host/usage/4").send({ used: true }).expect(403);
    await request(app()).put("/host/usage/4").send({}).expect(400);
    expect(state.records).toEqual([]);
  });
});
