import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express, { type RequestHandler } from "express";
import request from "supertest";

const state = vi.hoisted(() => ({
  updates: [] as Array<{ ids: number[]; update: Record<string, unknown> }>,
  tags: {} as Record<number, string | null>,
  audit: [] as unknown[],
}));

vi.mock("../../../logging/logger.js", () => ({
  databaseLogger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  sshLogger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  pluginLogger: { warn: vi.fn() },
}));
vi.mock("../../../audit/audit-logger.js", () => ({
  getRequestMeta: () => ({}),
  getAuditUsername: async () => "owner",
  logAudit: async (line: { details: string }) => {
    state.audit.push(JSON.parse(line.details));
  },
}));
vi.mock("../../../hosts/defaults/overrides.js", () => ({
  changeHostOverrides: async () => {},
}));
vi.mock("../../../hosts/defaults/recompute.js", () => ({
  recompute: async () => ({ changedHostIds: [] }),
}));
vi.mock("../../../hosts/defaults/service.js", () => ({
  folderCredentialIds: async () => [],
  setFolderCredentialDefault: async () => {},
}));
vi.mock("../../../hosts/host-plugin-settings.js", () => ({
  setHostPluginEnabled: async () => true,
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentHostRepository: () => ({
    listBulkUpdateState: async (_userId: string, ids: number[]) =>
      ids
        .filter((id) => id in state.tags)
        .map((id) => ({ id, credentialId: null, tags: state.tags[id] })),
    updateManyForUser: async (
      _userId: string,
      ids: number[],
      update: Record<string, unknown>,
    ) => {
      state.updates.push({ ids, update });
    },
  }),
}));

const { registerHostBulkRoutes } =
  await import("../../../hosts/routes/host-bulk-routes.js");
const { readAddTags } = await import("../../../hosts/bulk-update.js");
const { pluginEvents, TOPICS } = await import("../../../plugins/events.js");
const { clearHostLocks, provideHostLocks } =
  await import("../../../hosts/locks.js");

const pass: RequestHandler = (req, _res, next) => {
  (req as unknown as { userId: string }).userId = "owner";
  next();
};

function app() {
  const router = express.Router();
  registerHostBulkRoutes(router, pass, pass, pass);
  const server = express();
  server.use(express.json());
  server.use(router);
  return server;
}

beforeEach(() => {
  state.updates = [];
  state.audit = [];
  state.tags = { 1: "web,prod", 2: null, 3: "" };
});
afterEach(() => clearHostLocks());

describe("bulk add tags", () => {
  it("merges new tags into each host without duplicates", async () => {
    await request(app())
      .patch("/bulk-update")
      .send({ hostIds: [1, 2, 3], updates: { addTags: [" prod ", "db"] } })
      .expect(200);
    expect(state.updates).toEqual([
      { ids: [1], update: { tags: "web,prod,db" } },
      { ids: [2, 3], update: { tags: "prod,db" } },
    ]);
  });

  it("skips hosts that already have every tag", async () => {
    await request(app())
      .patch("/bulk-update")
      .send({ hostIds: [1], updates: { addTags: ["web"] } })
      .expect(200);
    expect(state.updates).toEqual([]);
  });

  it("refuses empty or bad tag lists", async () => {
    for (const addTags of [[], [""], ["a,b"], "web", [1], ["x".repeat(101)]]) {
      await request(app())
        .patch("/bulk-update")
        .send({ hostIds: [1], updates: { addTags } })
        .expect(400);
    }
    expect(state.updates).toEqual([]);
  });

  it("refuses tagging a locked host", async () => {
    provideHostLocks("cfg", "Config", {
      isLocked: (hostId) => hostId === 2,
      note: () => null,
      allowManualCreate: () => true,
    });
    await request(app())
      .patch("/bulk-update")
      .send({ hostIds: [1, 2], updates: { addTags: ["db"] } })
      .expect(403);
    expect(state.updates).toEqual([]);
  });

  it("dedupes and trims the list", () => {
    expect(readAddTags([" a", "a ", "b"])).toEqual(["a", "b"]);
  });
});

describe("bulk color", () => {
  it("saves a hex color and clears it with null or a bad value", async () => {
    for (const color of ["#EF4444", null, "red; drop"]) {
      await request(app())
        .patch("/bulk-update")
        .send({ hostIds: [1], updates: { color } })
        .expect(200);
    }
    expect(state.updates.map((u) => u.update)).toEqual([
      { color: "#ef4444" },
      { color: null },
      { color: null },
    ]);
  });
});

describe("bulk update", () => {
  const send = (body: unknown) =>
    request(app())
      .patch("/bulk-update")
      .send(body as object);

  it("tells whoever polls the hosts, and writes one audit line", async () => {
    const told: unknown[] = [];
    const off = pluginEvents.on(TOPICS.hostUpdated, (event) =>
      told.push(event),
    );
    try {
      await send({
        hostIds: [1, 2, 9],
        updates: { statusCheckEnabled: false },
      }).expect(200, {
        updated: 2,
        failed: 1,
        errors: ["1 host(s) not found or not owned"],
      });
      expect(told).toEqual([
        { hostId: 1, userId: "owner" },
        { hostId: 2, userId: "owner" },
      ]);
      expect(state.audit).toEqual([
        { changed: ["statusCheckEnabled"], hostIds: [1, 2] },
      ]);
      await send({ hostIds: [1], updates: { pin: true } }).expect(200);
      expect(told).toHaveLength(2);
    } finally {
      off();
    }
  });

  it("refuses ids and changes it can't read", async () => {
    for (const body of [
      undefined,
      {},
      { hostIds: [], updates: { pin: true } },
      { hostIds: ["x"], updates: { pin: true } },
      { hostIds: [{ id: 1 }], updates: { pin: true } },
      { hostIds: [1.5], updates: { pin: true } },
      { hostIds: [1], updates: {} },
      { hostIds: [1], updates: ["pin"] },
      { hostIds: [1], updates: { parentHostId: "x" } },
      { hostIds: Array.from({ length: 1001 }, (_, i) => i + 1), updates: {} },
    ]) {
      await send(body).expect(400);
    }
    await send({ hostIds: [77], updates: { pin: true } }).expect(404);
    expect(state.updates).toEqual([]);
  });
});
