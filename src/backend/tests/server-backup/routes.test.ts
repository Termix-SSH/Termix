import fs from "node:fs";
import type { AddressInfo } from "node:net";
import http from "node:http";
import path from "node:path";
import type Database from "better-sqlite3";
import express, { type Request, type RequestHandler } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fillSqlite,
  makeServer,
  openSqlite,
  PASSPHRASE,
  readSqlite,
  runAs,
  writeFiles,
  type TestServer,
} from "./support.js";

// Whole servers or bundles are made here, slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const state = vi.hoisted(() => ({
  live: null as unknown,
  users: [] as Array<Record<string, unknown>>,
  hosts: [] as unknown[],
  audits: [] as Array<Record<string, unknown>>,
  jobs: [] as Array<{ ended: string; detail: unknown; stop: () => void }>,
  factors: [] as unknown[],
  sessionStart: "2020-01-01T00:00:00.000Z",
  restarted: 0,
  settings: new Map<string, string>(),
}));

vi.mock("../../database/db/connection.js", () => ({
  getSqlite: () => state.live,
  getDb: () => null,
}));
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentUserRepository: () => ({
    countAll: async () => state.users.length,
    listAll: async () => state.users,
    findById: async (id: string) =>
      state.users.find((user) => user.id === id) ?? null,
  }),
  createCurrentHostRepository: () => ({
    listByUserId: async () => state.hosts,
  }),
  createCurrentCredentialRepository: () => ({ listByUserId: async () => [] }),
  createCurrentSessionRepository: () => ({
    findById: async () => ({ createdAt: state.sessionStart }),
  }),
  createCurrentSettingsRepository: () => ({
    get: async (key: string) => state.settings.get(key) ?? null,
    set: async (key: string, value: string) =>
      void state.settings.set(key, value),
  }),
}));
vi.mock("../../audit/audit-logger.js", () => ({
  logAudit: async (entry: Record<string, unknown>) =>
    void state.audits.push(entry),
  getAuditUsername: async (id: string) => id,
  getRequestMeta: () => ({ ipAddress: "127.0.0.1", userAgent: "test" }),
}));
vi.mock("../../auth/login-pipeline.js", () => ({
  evaluateSecondFactors: async () => ({ required: state.factors, blocked: [] }),
}));
vi.mock("../../jobs/jobs.js", () => ({
  jobs: {
    start: (input: { stop: () => void }) => {
      const job = { ended: "", detail: null as unknown, stop: input.stop };
      const end = (how: string) => (detail?: unknown) => {
        job.ended = how;
        job.detail = detail;
      };
      state.jobs.push(job);
      return {
        id: "job",
        update: () => {},
        done: end("done"),
        fail: end("failed"),
        stopped: end("stopped"),
      };
    },
  },
}));

const { hashPassword } = await import("../../auth/passwords.js");
const { recordStepUp, clearStepUp } = await import("../../auth/step-up.js");
const { resetRateLimits } = await import("../../http/rate-limit.js");
const { registerServerBackupRoutes } =
  await import("../../server-backup/routes.js");
const { setRestoring } = await import("../../server-backup/restoring.js");
const { applyRestore } = await import("../../server-backup/swap.js");
const { setRestart } = await import("../../utils/restart.js");

let from: TestServer;
let to: TestServer;
let server: http.Server;
let base: string;
const passwordHash = await hashPassword("admin password");
const admin = { id: "admin", username: "admin", isAdmin: true, passwordHash };

/** Stands in for the real check, which has its own tests. */
const requireAdmin: RequestHandler = (req, res, next) => {
  if (req.headers.authorization !== "admin") {
    return void res.status(403).json({ error: "Admin access required" });
  }
  Object.assign(req as Request & Record<string, unknown>, {
    userId: "admin",
    sessionId: "session",
    ...(req.headers["x-key"] && { apiKeyId: "key" }),
  });
  next();
};

beforeEach(async () => {
  Object.assign(state, {
    users: [admin],
    hosts: [],
    audits: [],
    jobs: [],
    factors: [],
    sessionStart: "2020-01-01T00:00:00.000Z",
    restarted: 0,
  });
  state.settings.clear();
  resetRateLimits();
  clearStepUp("admin");
  setRestoring(false);
  setRestart(() => void state.restarted++);
  from = makeServer();
  to = makeServer();
  runAs(from);
  await fillSqlite(from);
  writeFiles(from);
  state.live = openSqlite(from);
  const app = express();
  app.use(express.json());
  registerServerBackupRoutes(app, requireAdmin);
  server = app.listen(0, "127.0.0.1");
  await new Promise((ready) => server.once("listening", ready));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/server-backup`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  (state.live as Database.Database).close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const { dir } of [from, to]) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function call(
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = { authorization: "admin" },
) {
  const res = await fetch(base + url, {
    method,
    headers: { "content-type": "application/json", ...headers },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: (text ? JSON.parse(text) : {}) as Record<string, never>,
  };
}

const good = {
  passphrase: PASSPHRASE,
  currentPassword: "admin password",
  recordings: true,
};
const jobEnd = () =>
  vi.waitFor(() => expect(state.jobs.at(-1)?.ended).not.toBe(""), 20_000);

async function makeBackup(body: Record<string, unknown> = good) {
  const { status, body: made } = await call("POST", "", body);
  expect(status).toBe(202);
  await jobEnd();
  expect(state.jobs.at(-1)).toMatchObject({ ended: "done", detail: null });
  return String(made.name);
}

async function download(name: string): Promise<Buffer> {
  const { body } = await call("POST", `/${name}/download`);
  const res = await fetch(`${base}/download?ticket=${body.ticket}`);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-disposition")).toContain(name);
  const again = await fetch(`${base}/download?ticket=${body.ticket}`);
  expect(again.status).toBe(404);
  return Buffer.from(await res.arrayBuffer());
}

const open = {};
const newServer = () => {
  runAs(to);
  state.users = [];
};
async function send(file: Buffer): Promise<string> {
  const started = await call(
    "POST",
    "/restore/upload",
    { size: file.length },
    open,
  );
  expect(started.status).toBe(200);
  const id = String(started.body.id);
  const part = 100_000;
  for (let at = 0; at < file.length; at += part) {
    const res = await fetch(`${base}/restore/upload/${id}?offset=${at}`, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array(file.subarray(at, at + part)),
    });
    expect(await res.json()).toEqual({
      received: Math.min(at + part, file.length),
    });
  }
  return id;
}
const restore = (id: string, passphrase = PASSPHRASE) =>
  call("POST", "/restore", { id, passphrase }, open);
const status = async () =>
  (await call("GET", "/restore", undefined, open)).body;
const endsAs = (step: string) =>
  vi.waitFor(async () => expect((await status()).step).toBe(step), 20_000);

describe("making a backup", () => {
  it("goes from one server to an empty one, all over HTTP", async () => {
    const name = await makeBackup();
    expect(state.audits.at(-1)).toMatchObject({
      action: "create_server_backup",
      resourceName: name,
      success: true,
    });
    const listed = (await call("GET", "")).body as Record<string, unknown>;
    expect(listed.backups).toEqual([expect.objectContaining({ name })]);
    expect(listed.size).toEqual({
      data: expect.any(Number),
      recordings: "recorded".length + "desktop".length,
    });

    const file = await download(name);
    expect(state.audits.at(-1)?.action).toBe("download_server_backup");
    const before = await readSqlite(from);

    newServer();
    expect(await status()).toMatchObject({ available: true, step: "idle" });
    expect((await restore(await send(file))).status).toBe(202);
    await endsAs("restarting");
    await vi.waitFor(() => expect(state.restarted).toBe(1), 5000);

    expect(applyRestore(to.dir, { countTry: true })).toBe("swapped");
    const { settings } = await readSqlite(to);
    expect(settings).toEqual(before.settings);
    expect(
      fs
        .readdirSync(path.join(to.dir, ".restore"))
        .filter((entry) => entry.startsWith("upload")),
    ).toEqual([]);
  });

  it("asks for the password again, and takes only the right one", async () => {
    const ask = async (body: Record<string, unknown>) => {
      const answer = await call("POST", "", { ...good, ...body });
      return [answer.status, answer.body.code];
    };
    expect(await ask({ currentPassword: undefined })).toEqual([
      403,
      "PASSWORD_REQUIRED",
    ]);
    expect(await ask({ currentPassword: "wrong" })).toEqual([
      403,
      "WRONG_PASSWORD",
    ]);
    expect(await ask({ passphrase: "too short" })).toEqual([
      400,
      "PASSPHRASE_LENGTH",
    ]);
    for (let i = 0; i < 9; i++) await ask({ currentPassword: "wrong" });
    expect((await ask({}))[0]).toBe(429);
    expect(state.jobs).toEqual([]);
  });

  it("asks for the second factor instead when there is one", async () => {
    state.factors = [{ id: "totp" }];
    const { status, body } = await call("POST", "", good);
    expect([status, body.code]).toEqual([403, "STEP_UP_REQUIRED"]);
    recordStepUp("admin", "session", Date.now() - 6 * 60_000);
    expect((await call("POST", "", good)).status).toBe(403);
    recordStepUp("admin", "another session");
    expect((await call("POST", "", good)).status).toBe(403);
    recordStepUp("admin", "session");
    await makeBackup({ passphrase: PASSPHRASE });
  });

  it("wants a fresh sign in from an account with neither", async () => {
    state.users = [{ ...admin, passwordHash: null }];
    const { status, body } = await call("POST", "", good);
    expect([status, body.code]).toEqual([403, "SIGN_IN_AGAIN"]);
    state.sessionStart = new Date().toISOString();
    await makeBackup();
  });

  it("is not for API keys or people who are no admin", async () => {
    const key = await call("POST", "", good, {
      authorization: "admin",
      "x-key": "1",
    });
    expect([key.status, key.body.code]).toEqual([403, "SESSION_REQUIRED"]);
    for (const [method, url] of [
      ["GET", ""],
      ["POST", ""],
      ["POST", "/termix-1.tmxbackup/download"],
      ["DELETE", "/termix-1.tmxbackup"],
    ]) {
      const { status } = await call(
        method,
        url,
        method === "GET" ? undefined : {},
        open,
      );
      expect(status, `${method} ${url}`).toBe(403);
    }
  });

  it("makes one at a time, and leaves nothing when it is stopped", async () => {
    const first = call("POST", "", good);
    const second = await call("POST", "", good);
    const statuses = [(await first).status, second.status].sort();
    expect(statuses).toEqual([202, 409]);
    state.jobs[0].stop();
    await jobEnd();
    const { backups } = (await call("GET", "")).body as {
      backups: unknown[];
    };
    if (state.jobs[0].ended === "stopped") {
      expect(backups).toEqual([]);
      expect(state.audits.at(-1)).toMatchObject({ success: false });
    }
    const folder = fs.readdirSync(path.join(from.dir, "backups", "server"));
    expect(folder.filter((name) => name.endsWith(".part"))).toEqual([]);
  });

  it("knows the free space before the first backup makes the folder", async () => {
    const { freeBytes } = (await call("GET", "")).body as {
      freeBytes: number;
    };
    expect(freeBytes).toBeGreaterThan(0);
  });

  it("says which database is in use and if it can move", async () => {
    const database = async () =>
      ((await call("GET", "")).body as { database: unknown }).database;
    expect(await database()).toEqual({ type: "sqlite", canMove: true });
    vi.stubEnv("ELECTRON_EMBEDDED", "true");
    expect(await database()).toEqual({ type: "sqlite", canMove: false });
  });

  it("gives and deletes only its own files", async () => {
    const name = await makeBackup();
    fs.writeFileSync(path.join(from.dir, "backups", "other.txt"), "");
    for (const wrong of [
      "..%2Fother.txt",
      "..%2F..%2F.env",
      "termix-..%2F..%2F.env",
      "older.tmxbackup",
    ]) {
      expect((await call("POST", `/${wrong}/download`, {})).status).toBe(404);
      expect((await call("DELETE", `/${wrong}`)).status).toBe(404);
    }
    fs.symlinkSync(
      path.join(from.dir, ".env"),
      path.join(from.dir, "backups", "server", "termix-link.tmxbackup"),
    );
    expect(
      (await call("POST", "/termix-link.tmxbackup/download", {})).status,
    ).toBe(404);
    expect((await call("DELETE", `/${name}`)).status).toBe(204);
    expect(state.audits.at(-1)?.action).toBe("delete_server_backup");
    expect((await call("DELETE", `/${name}`)).status).toBe(404);
  });
});

describe("the saved schedule", () => {
  const daily = {
    schedule: "daily",
    hour: 3,
    zone: "America/Chicago",
    passphrase: PASSPHRASE,
    currentPassword: "admin password",
  };

  it("needs the same proof as a backup, and keeps its secrets", async () => {
    const refused = await call("PUT", "/schedule", {
      ...daily,
      currentPassword: undefined,
    });
    expect([refused.status, refused.body.code]).toEqual([
      403,
      "PASSWORD_REQUIRED",
    ]);
    expect((await call("PUT", "/schedule", daily)).status).toBe(200);
    expect(state.audits.at(-1)?.action).toBe("update_server_backup_schedule");

    const listed = (await call("GET", "")).body as Record<string, never>;
    expect(listed.schedule).toMatchObject({
      schedule: "daily",
      hasPassphrase: true,
      s3: null,
    });
    expect(JSON.stringify(listed)).not.toContain(PASSPHRASE);
    expect(listed.folder).toContain("backups");
  });

  it("backs up now with the saved passphrase", async () => {
    const none = await call("POST", "/run", {
      currentPassword: "admin password",
    });
    expect([none.status, none.body.code]).toEqual([400, "passphrase"]);
    await call("PUT", "/schedule", daily);
    expect((await call("POST", "/run", {})).status).toBe(403);
    const { status } = await call("POST", "/run", {
      currentPassword: "admin password",
    });
    expect(status).toBe(202);
    await jobEnd();
    expect(state.jobs.at(-1)).toMatchObject({ ended: "done" });
    await vi.waitFor(async () => {
      const { history } = (await call("GET", "")).body as {
        history: Array<{ ok: boolean; trigger: string }>;
      };
      expect(history).toMatchObject([{ ok: true, trigger: "now" }]);
    });
  });

  it("says why a setting was refused", async () => {
    const short = await call("PUT", "/schedule", {
      ...daily,
      passphrase: "short",
    });
    expect([short.status, short.body.code]).toEqual([400, "PASSPHRASE_LENGTH"]);
    const bucket = await call("PUT", "/schedule", {
      ...daily,
      s3: { bucket: "b", accessKeyId: "a", endpoint: "ftp://nowhere" },
    });
    expect([bucket.status, bucket.body.code]).toEqual([400, "DESTINATION"]);
  });
});

describe("restoring on a new server", () => {
  it("is closed once there is an account", async () => {
    runAs(to);
    expect(await status()).toEqual({ available: false });
    for (const [method, url, body] of [
      ["POST", "/restore/upload", { size: 5 }],
      ["PUT", "/restore/upload/x?offset=0", {}],
      ["POST", "/restore", { id: "x", passphrase: PASSPHRASE }],
    ] as const) {
      const answer = await call(method, url, body, open);
      expect([answer.status, answer.body.code]).toEqual([403, "notEmpty"]);
    }
    expect(fs.existsSync(path.join(to.dir, ".restore"))).toBe(false);
  });

  it("says what was wrong and takes another try", async () => {
    const file = await download(await makeBackup());
    newServer();
    const id = await send(file);
    await restore(id, "not the passphrase");
    await endsAs("failed");
    expect(await status()).toMatchObject({ code: "wrongPassphrase" });
    expect(state.restarted).toBe(0);

    // The upload is still there.
    expect((await restore(id)).status).toBe(202);
    await endsAs("restarting");
    // Nothing else gets in from here on.
    expect((await restore(id)).status).toBe(409);
    expect(
      (await call("POST", "/restore/upload", { size: 5 }, open)).status,
    ).toBe(409);
  });

  it("only takes the parts in order, and only as much as was said", async () => {
    newServer();
    const started = await call("POST", "/restore/upload", { size: 10 }, open);
    const put = async (id: string, offset: number, bytes: number) => {
      const res = await fetch(`${base}/restore/upload/${id}?offset=${offset}`, {
        method: "PUT",
        headers: { "content-type": "application/octet-stream" },
        body: new Uint8Array(bytes),
      });
      return res.ok ? ((await res.json()) as unknown) : res.status;
    };
    const id = String(started.body.id);
    expect(await put(id, 0, 6)).toEqual({ received: 6 });
    expect(await put(id, 0, 6)).toEqual({ received: 6 });
    expect(await put(id, 8, 2)).toEqual({ received: 6 });
    expect(await put(id, 6, 5)).toEqual({ received: 6 });
    expect(await put("other", 6, 4)).toBe(404);
    expect((await restore(id)).body.code).toBe("damaged");
    expect(await put(id, 6, 4)).toEqual({ received: 10 });
    await restore(id);
    await endsAs("failed");
    expect(await status()).toMatchObject({ code: "notABackup" });
    for (const size of [0, -1, 1.5, "9", undefined]) {
      const { status } = await call("POST", "/restore/upload", { size }, open);
      expect(status).toBe(400);
    }
    const huge = await call(
      "POST",
      "/restore/upload",
      { size: Number.MAX_SAFE_INTEGER },
      open,
    );
    expect([huge.status, huge.body.code]).toEqual([507, "noSpace"]);
  });

  it("on the desktop, answers its own window while the app is still empty", async () => {
    runAs(to);
    vi.stubEnv("ELECTRON_EMBEDDED", "true");
    state.users = [{ id: "me", username: "local", passwordHash: "" }];
    const app = { "x-electron-app": "true" };
    const available = async (headers: Record<string, string>) =>
      (await call("GET", "/restore", undefined, headers)).body.available;
    expect(await available(app)).toBe(true);
    expect(await available({})).toBe(false);
    state.hosts = [{}];
    expect(await available(app)).toBe(false);
    state.hosts = [];
    state.users[0].passwordHash = "x";
    expect(await available(app)).toBe(false);
  });
});
