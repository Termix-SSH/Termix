/**
 * The admin routes for plugins after the update: the view, Turn on and
 * Retry, and taking the old plugins file.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express, { type RequestHandler } from "express";
import request from "supertest";
import * as tar from "tar";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  view: null as unknown,
  record: null as null | {
    plugins: Record<string, { id: string; status: string; nextTryAt?: string }>;
  },
  restoreOne: vi.fn(),
  run: vi.fn(),
  linked: false,
  admin: true,
  audits: [] as unknown[],
  dataDir: "",
  failView: false,
}));

vi.mock("../../../logging/logger.js", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { databaseLogger: log, pluginLogger: log };
});
vi.mock("../../../upgrade/old-plugins/index.js", () => ({
  afterUpdateView: async () => {
    if (h.failView) throw new Error("secret detail");
    return h.view;
  },
}));
vi.mock("../../../upgrade/old-plugins/record.js", () => ({
  readRecord: async () => h.record,
  updateRecord: async (change: (r: unknown) => void) => {
    if (h.record) change(h.record);
    return h.record;
  },
}));
vi.mock("../../../upgrade/old-plugins/restore.js", () => ({
  dataDir: () => h.dataDir,
  restoreOne: (...args: unknown[]) => h.restoreOne(...args),
  runOldPluginRestore: () => h.run(),
}));

const { registerAfterUpdateRoutes } =
  await import("../../../plugins/routes/plugins-after-update.js");

function app() {
  const router = express.Router();
  const authenticateJWT: RequestHandler = (_req, _res, next) => next();
  const requireManagePlugins: RequestHandler = (_req, res, next) => {
    if (!h.admin) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    next();
  };
  registerAfterUpdateRoutes(router, {
    authenticateJWT,
    requireManagePlugins,
    refuseOnLinkedDesktop: async (res) => {
      if (!h.linked) return false;
      res.status(409).json({ error: "managed by the server" });
      return true;
    },
    audit: async (_req, action, pluginId, details) =>
      void h.audits.push({ action, pluginId, details }),
  });
  const server = express();
  server.use("/plugins", router);
  return server;
}

async function oldPluginsTar(ids: string[]): Promise<Buffer> {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "route-tar-"));
  for (const id of ids) {
    fs.writeFileSync(path.join(src, `${id}.tmxplug`), id);
    fs.writeFileSync(path.join(src, `${id}.tmxplug.sig`), "sig");
  }
  const file = path.join(src, "out.tar");
  await tar.create(
    { file, cwd: src },
    ids.flatMap((id) => [`${id}.tmxplug`, `${id}.tmxplug.sig`]),
  );
  const buffer = fs.readFileSync(file);
  fs.rmSync(src, { recursive: true, force: true });
  return buffer;
}

beforeEach(() => {
  h.view = null;
  h.record = null;
  h.restoreOne = vi.fn(async (id: string) => ({ id, status: "back" }));
  h.run = vi.fn();
  h.linked = false;
  h.admin = true;
  h.audits = [];
  h.failView = false;
  h.dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "route-data-"));
});

afterEach(() => {
  fs.rmSync(h.dataDir, { recursive: true, force: true });
});

describe("GET /plugins/after-update", () => {
  it("answers the view, or null", async () => {
    expect((await request(app()).get("/plugins/after-update")).body).toEqual({
      afterUpdate: null,
    });
    h.view = { plugins: [], builtIn: [{ id: "snippets", name: "Snippets" }] };
    expect(
      (await request(app()).get("/plugins/after-update")).body.afterUpdate,
    ).toEqual(h.view);
  });

  it("is for plugin admins only", async () => {
    h.admin = false;
    expect((await request(app()).get("/plugins/after-update")).status).toBe(
      403,
    );
  });

  it("keeps error details out of a 500", async () => {
    h.failView = true;
    const res = await request(app()).get("/plugins/after-update");
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("secret detail");
  });
});

describe("POST /plugins/after-update/:id/restore", () => {
  it("tries an off or failed plugin again now", async () => {
    h.record = {
      plugins: {
        cron: { id: "cron", status: "off" },
        git: { id: "git", status: "failed", nextTryAt: "x" },
      },
    };
    for (const id of ["cron", "git"]) {
      const res = await request(app()).post(
        `/plugins/after-update/${id}/restore`,
      );
      expect(res.status).toBe(200);
      expect(res.body.plugin).toEqual({ id, status: "back" });
      expect(h.record.plugins[id]).toMatchObject({ status: "waiting" });
      expect(h.record.plugins[id].nextTryAt).toBeUndefined();
    }
    expect(h.audits).toEqual([
      {
        action: "plugin_restore_after_update",
        pluginId: "cron",
        details: { status: "back" },
      },
      {
        action: "plugin_restore_after_update",
        pluginId: "git",
        details: { status: "back" },
      },
    ]);
  });

  it("hands the old plugins file to the restore when there is one", async () => {
    h.record = { plugins: { cron: { id: "cron", status: "off" } } };
    fs.writeFileSync(
      path.join(h.dataDir, "termix-old-plugins.tar"),
      await oldPluginsTar(["cron"]),
    );
    await request(app()).post("/plugins/after-update/cron/restore");
    const offline = h.restoreOne.mock.calls[0][1] as Map<string, unknown>;
    expect([...offline.keys()]).toEqual(["cron"]);
  });

  it("refuses plugins that were not on and retired layouts", async () => {
    h.record = {
      plugins: { "original-layout": { id: "x", status: "retired" } },
    };
    expect(
      (await request(app()).post("/plugins/after-update/notes/restore")).status,
    ).toBe(404);
    for (const id of ["__proto__", "constructor"]) {
      const answer = await request(app()).post(
        `/plugins/after-update/${id}/restore`,
      );
      expect(answer.status).toBe(404);
    }
    const retired = await request(app()).post(
      "/plugins/after-update/original-layout/restore",
    );
    expect(retired.status).toBe(409);
    expect(retired.body.code).toBe("BUILT_IN");
    expect(h.restoreOne).not.toHaveBeenCalled();
  });

  it("is refused on a linked desktop and for non admins", async () => {
    h.record = { plugins: { cron: { id: "cron", status: "off" } } };
    h.linked = true;
    expect(
      (await request(app()).post("/plugins/after-update/cron/restore")).status,
    ).toBe(409);
    h.linked = false;
    h.admin = false;
    expect(
      (await request(app()).post("/plugins/after-update/cron/restore")).status,
    ).toBe(403);
    expect(h.restoreOne).not.toHaveBeenCalled();
  });

  it("keeps error details out of a 500", async () => {
    h.record = { plugins: { cron: { id: "cron", status: "off" } } };
    h.restoreOne = vi.fn(async () => {
      throw new Error("secret detail");
    });
    const res = await request(app()).post("/plugins/after-update/cron/restore");
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("secret detail");
  });
});

describe("POST /plugins/after-update/file", () => {
  it("saves the file in the data folder and starts the restore", async () => {
    h.record = {
      plugins: { cron: { id: "cron", status: "waiting", nextTryAt: "later" } },
    };
    const body = await oldPluginsTar(["cron", "git"]);
    const res = await request(app())
      .post("/plugins/after-update/file")
      .set("Content-Type", "application/octet-stream")
      .send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ packages: 2 });
    expect(
      fs.readFileSync(path.join(h.dataDir, "termix-old-plugins.tar")),
    ).toEqual(body);
    expect(h.record.plugins.cron.nextTryAt).toBeUndefined();
    expect(h.run).toHaveBeenCalledTimes(1);
    expect(h.audits).toHaveLength(1);
  });

  it("leaves no half written file behind", async () => {
    h.record = { plugins: {} };
    // A folder in its place, so the last step fails.
    fs.mkdirSync(path.join(h.dataDir, "termix-old-plugins.tar", "x"), {
      recursive: true,
    });
    const res = await request(app())
      .post("/plugins/after-update/file")
      .set("Content-Type", "application/octet-stream")
      .send(await oldPluginsTar(["cron"]));
    expect(res.status).toBe(500);
    expect(fs.readdirSync(h.dataDir)).toEqual(["termix-old-plugins.tar"]);
  });

  it("refuses an empty body and a file that is not one", async () => {
    const empty = await request(app())
      .post("/plugins/after-update/file")
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.alloc(0));
    expect(empty.status).toBe(400);
    const wrong = await request(app())
      .post("/plugins/after-update/file")
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.from("hello"));
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe("INVALID_FILE");
    expect(fs.readdirSync(h.dataDir)).toEqual([]);
    expect(h.run).not.toHaveBeenCalled();
  });

  it("is refused on a linked desktop", async () => {
    h.linked = true;
    const res = await request(app())
      .post("/plugins/after-update/file")
      .set("Content-Type", "application/octet-stream")
      .send(await oldPluginsTar(["cron"]));
    expect(res.status).toBe(409);
  });
});
