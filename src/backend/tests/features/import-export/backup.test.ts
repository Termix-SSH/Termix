import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express, { type Router } from "express";
import {
  createMockCtx,
  type MockPluginContext,
} from "../../../plugins/sdk/testing.js";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";
import { manifest as manifestJson } from "../../../features/import-export/manifest.js";
import { activate } from "../../../features/import-export/activate.js";
import {
  openBackup,
  sealBackup,
} from "../../../features/import-export/backup-crypto.js";
import {
  backupFiles,
  backupTiming,
  createBackups,
} from "../../../features/import-export/s3-backup.js";
import { prepareHostImports } from "../../../hosts/import/host-import-order.js";
import { nextRun } from "../../../schedule/timing.js";
import { featureContextOf } from "../../fixtures/feature-context.js";
import { fakeSavedSchedules } from "../../fixtures/saved-schedules.js";
import { FAKE_KEYS, startFakeS3 } from "../../fixtures/fake-s3.js";

const job = vi.hoisted(() => ({ done: vi.fn(), fail: vi.fn() }));
const startJob = vi.hoisted(() => vi.fn(() => job));
vi.mock("../../../jobs/jobs.js", () => ({ jobs: { start: startJob } }));

const state = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  allowed: true,
  row: null as Record<string, unknown> | null,
}));
vi.mock("../../../database/repositories/factory.js", async (original) => ({
  ...(await original<object>()),
  createCurrentSettingsRepository: () => ({
    get: async (key: string) => state.settings.get(key) ?? null,
    set: async (key: string, value: string) =>
      void state.settings.set(key, value),
  }),
}));
vi.mock("../../../database/raw-query.js", () => ({
  rawDb: async () => ({}),
  query: async () => (state.row ? [state.row] : []),
}));
vi.mock("../../../rbac/permission-manager.js", async (original) => ({
  ...(await original<object>()),
  PermissionManager: {
    getInstance: () => ({ hasPermission: async () => state.allowed }),
  },
}));
vi.mock("../../../plugins/plugin-seal.js", async (original) => ({
  ...(await original<object>()),
  unsealForPlugin: async () =>
    JSON.stringify({
      accessKeyId: "old-access",
      secretAccessKey: "old-secret",
    }),
}));

const manifest = manifestJson as unknown as PluginManifest;

describe("backup files", () => {
  it("opens with the right passphrase only", () => {
    const sealed = sealBackup('{"hosts":[1]}', "correct horse");
    expect(sealed).not.toContain('"hosts":[1]');
    expect(openBackup(sealed, "correct horse")).toBe('{"hosts":[1]}');
    expect(() => openBackup(sealed, "wrong one")).toThrow(/passphrase/);
    expect(() => openBackup("{}", "x")).toThrow(/not a Termix/);
  });

  it("refuses a damaged file before it works on the key", () => {
    const sealed = JSON.parse(sealBackup("{}", "correct horse"));
    for (const change of [
      { n: (1 << 15) + 1 },
      { n: 1 << 20 },
      { salt: 5 },
      { iv: "" },
      { tag: "AAAA" },
      { data: null },
    ]) {
      expect(() =>
        openBackup(JSON.stringify({ ...sealed, ...change }), "correct horse"),
      ).toThrow("This backup is damaged");
    }
  });

  it("plans daily and weekly times in the saved zone", () => {
    const from = new Date("2026-11-19T10:00:00Z");
    const next = (schedule: "daily" | "weekly", hour: number, zone = "UTC") =>
      nextRun(backupTiming(schedule, hour, zone)!, from)?.toISOString();
    expect(backupTiming("off", 3, "UTC")).toBeNull();
    expect(next("daily", 3)).toBe("2026-11-20T03:00:00.000Z");
    expect(next("daily", 12)).toBe("2026-11-19T12:00:00.000Z");
    expect(next("weekly", 3)).toBe("2026-11-22T03:00:00.000Z");
    expect(next("daily", 3, "America/Chicago")).toBe(
      "2026-11-20T09:00:00.000Z",
    );
  });

  it("picks only its own files, newest first", () => {
    const files = backupFiles(
      [
        "x/termix-hosts-20260101-000000.json",
        "x/termix-hosts-20260102-000000.json",
        "x/other.json",
        "y/termix-hosts-20260103-000000.json",
      ].map((key) => ({ key, size: 1, modifiedAt: null })),
      "x/",
    );
    expect(files.map((f) => f.key)).toEqual([
      "x/termix-hosts-20260102-000000.json",
      "x/termix-hosts-20260101-000000.json",
    ]);
  });
});

describe("backup routes", () => {
  let mock: MockPluginContext;
  let server: http.Server;
  let port: number;
  let s3: Awaited<ReturnType<typeof startFakeS3>>;

  beforeEach(async () => {
    s3 = await startFakeS3();
    state.settings.set(
      "backup_private_endpoint_allowlist",
      JSON.stringify(["127.0.0.1"]),
    );
    let router: Router | null = null;
    mock = createMockCtx({
      sandbox: true,
      pluginId: manifest.id,
      manifest,
      capabilities: manifest.capabilities,
      router: () => (router = express.Router()),
      permissions: ["import-export.use"],
    });
    await activate(await featureContextOf(mock));
    const app = express();
    app.use(express.json());
    app.use((_req, _res, next) => {
      mock.setActor("user-1");
      next();
    });
    app.use((req, res, next) => router!(req, res, next));
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await s3.close();
  });

  async function request(method: string, path: string, body?: unknown) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  }

  const bucket = () => ({
    endpoint: s3.endpoint,
    bucket: s3.bucket,
    prefix: "termix",
    ...FAKE_KEYS,
  });

  it("saves without showing secrets, backs up, keeps N and restores", async () => {
    expect((await request("GET", "/backup")).body).toEqual({ config: null });
    expect((await request("PUT", "/backup", { s3: bucket() })).status).toBe(
      400,
    );
    const wrong = await request("PUT", "/backup", {
      s3: { ...bucket(), bucket: "missing" },
      passphrase: "long enough",
    });
    expect(wrong.body.error).toBe("There is no bucket with that name");

    const saved = await request("PUT", "/backup", {
      s3: bucket(),
      schedule: "daily",
      hour: 2,
      zone: "America/Chicago",
      keep: 1,
      passphrase: "long enough",
    });
    expect(saved.status).toBe(200);
    expect(saved.body.config).toMatchObject({
      zone: "America/Chicago",
      s3: { prefix: "termix/", pathStyle: true },
      hasPassphrase: true,
    });
    const text = JSON.stringify(saved.body);
    expect(text).not.toContain("long enough");
    expect(text).not.toContain(FAKE_KEYS.secretAccessKey);
    expect(text).not.toContain("Sealed");

    vi.spyOn(mock.ctx.hosts, "exportMany").mockResolvedValue({
      hosts: [{ name: "web", ip: "10.0.0.1", password: "hunter2" }],
    });
    s3.objects.set(
      "termix/termix-hosts-20200101-000000.json",
      Buffer.from("old"),
    );
    const run = await request("POST", "/backup/run");
    expect(run.status).toBe(200);
    expect(startJob).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "host-backup" }),
    );
    expect(job.done).toHaveBeenCalledOnce();
    expect(run.body.hosts).toBe(1);
    expect([...s3.objects.keys()]).toEqual([run.body.key]);
    expect(s3.objects.get(run.body.key)!.toString()).not.toContain("hunter2");

    const listed = await request("GET", "/backup/files");
    expect(listed.body.files).toHaveLength(1);

    const importAll = vi.fn(async (_hosts: unknown[]) => ({
      success: 1,
      updated: 0,
      skipped: 0,
      failed: 0,
      errors: [],
      createdHostIds: [],
    }));
    Object.assign(mock.ctx.hosts, { importAll });
    const bad = await request("POST", "/backup/restore", {
      key: run.body.key,
      passphrase: "not the one",
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain("type the passphrase it was made with");

    // A broken file is named as that, not as a bucket that can't be reached.
    const broken = "termix/termix-hosts-20200202-000000.json";
    s3.objects.set(broken, Buffer.from("not a backup"));
    const damaged = await request("POST", "/backup/restore", { key: broken });
    expect(damaged).toEqual({
      status: 400,
      body: { error: "This is not a Termix hosts backup" },
    });
    s3.objects.delete(broken);
    const restored = await request("POST", "/backup/restore", {
      key: run.body.key,
    });
    expect(restored.body).toMatchObject({ success: 1 });
    expect(importAll.mock.calls[0][0][0]).toMatchObject({
      name: "web",
      password: "hunter2",
    });

    const outside = await request("POST", "/backup/restore", {
      key: "elsewhere/termix-hosts-20200101-000000.json",
    });
    expect(outside.status).toBe(400);

    // The saved secret stays when the field is left empty.
    const kept = await request("PUT", "/backup", {
      s3: { ...bucket(), secretAccessKey: "" },
      schedule: "off",
    });
    expect(kept.status).toBe(200);
    const moved = await request("PUT", "/backup", {
      s3: {
        ...bucket(),
        endpoint: "http://elsewhere.example",
        secretAccessKey: "",
      },
    });
    expect(moved.body.error).toBe("Enter the secret access key");
  });
});

describe("restoring many hosts", () => {
  it("finds a jump host that is more than 100 hosts away", async () => {
    const s3 = await startFakeS3();
    state.settings.set(
      "backup_private_endpoint_allowlist",
      JSON.stringify(["127.0.0.1"]),
    );
    try {
      const mock = createMockCtx({
        pluginId: manifest.id,
        manifest,
        capabilities: manifest.capabilities,
      });
      const backups = createBackups(await featureContextOf(mock));
      await backups.save("user-1", {
        s3: { endpoint: s3.endpoint, bucket: s3.bucket, ...FAKE_KEYS },
        passphrase: "long enough",
      });
      const hosts = Array.from({ length: 150 }, (_, i) => ({
        exportId: i + 1,
        name: `host-${i + 1}`,
        ip: `10.0.0.${i + 1}`,
        port: 22,
        username: "root",
        jumpHosts: i === 0 ? [{ hostId: 150 }] : [],
      }));
      vi.spyOn(mock.ctx.hosts, "exportMany").mockResolvedValue({ hosts });
      // The real ordering step, which refuses a jump host it was not given.
      const importHosts = async (list: unknown[]) => ({
        success: prepareHostImports(list as Record<string, unknown>[]).length,
        updated: 0,
        skipped: 0,
        failed: 0,
        errors: [],
        createdHostIds: [],
      });
      Object.assign(mock.ctx.hosts, {
        importMany: importHosts,
        importAll: importHosts,
      });

      const { key } = await backups.run("user-1");
      expect(await backups.restore("user-1", key, "", false)).toEqual({
        success: 150,
        updated: 0,
        skipped: 0,
        failed: 0,
      });
    } finally {
      await s3.close();
    }
  });
});

describe("setups made with an Object Storage login", () => {
  const old = {
    accountId: 1,
    bucket: "backups",
    prefix: "termix/",
    schedule: "daily",
    hour: 2,
    keep: 3,
    passphraseSealed: "sealed",
    lastRunAt: null,
    lastStatus: "success",
    lastError: null,
  };

  async function load() {
    vi.useFakeTimers({
      now: new Date("2027-01-01T01:00:00Z"),
      toFake: ["Date"],
    });
    const mock = createMockCtx({
      pluginId: manifest.id,
      manifest,
      capabilities: manifest.capabilities,
    });
    const fake = fakeSavedSchedules();
    const ctx = await featureContextOf(mock, fake);
    await ctx.kv.set("backup:user-1", old);
    const backups = createBackups(ctx);
    await backups.restoreSchedules();
    await backups.restoreSchedules();
    vi.useRealTimers();
    return {
      rows: fake.rows,
      saved: (await ctx.kv.get("backup:user-1")) as Record<string, never>,
      view: await backups.view("user-1"),
      backups,
    };
  }

  beforeEach(() => {
    state.settings.clear();
    state.allowed = true;
    state.row = {
      endpoint: "http://192.168.1.20:9000/",
      region: "garage",
      path_style: 1,
      credentials: "sealed-by-object-storage",
      ca: null,
    };
  });

  it("gets the login, keeps the same moment and stays reachable", async () => {
    const { rows, saved, view } = await load();
    expect(saved).not.toHaveProperty("accountId");
    expect(view).toMatchObject({
      zone: "UTC",
      hour: 2,
      lastStatus: "success",
      s3: {
        endpoint: "http://192.168.1.20:9000",
        region: "garage",
        bucket: "backups",
        prefix: "termix/",
        accessKeyId: "old-access",
      },
    });
    expect(JSON.stringify(view)).not.toContain("old-secret");
    expect(rows).toMatchObject([
      { item: "user-1", nextRunAt: "2027-01-01T02:00:00.000Z" },
    ]);
    expect(state.settings.get("backup_private_endpoint_allowlist")).toBe(
      '["192.168.1.20"]',
    );
  });

  it("asks for the keys again when the user may not use the login", async () => {
    state.allowed = false;
    const { view } = await load();
    expect(view).toMatchObject({
      s3: null,
      lastStatus: "failed",
      lastError: expect.stringContaining("Enter the bucket and keys again"),
    });
    expect(state.settings.size).toBe(0);
  });

  it("only sends borrowed keys where they were used", async () => {
    const { backups } = await load();
    await expect(
      backups.save("user-1", {
        s3: {
          endpoint: "http://192.168.1.20:9000",
          bucket: "someone-elses",
          accessKeyId: "old-access",
        },
      }),
    ).rejects.toThrow("Enter the secret access key");
  });
});

describe("scheduled backups", () => {
  const config = {
    s3: null,
    schedule: "daily",
    hour: 2,
    zone: "UTC",
    keep: 3,
    passphraseSealed: "sealed",
    lastRunAt: null,
    lastStatus: null,
    lastError: null,
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  async function setUp(saved: Record<string, unknown>) {
    vi.useFakeTimers({ now: new Date("2027-01-01T01:59:30Z") });
    const mock = createMockCtx({
      pluginId: manifest.id,
      manifest,
      capabilities: manifest.capabilities,
    });
    const fake = fakeSavedSchedules();
    const { rows } = fake;
    const ctx = await featureContextOf(mock, fake);
    for (const [key, value] of Object.entries(saved)) {
      await ctx.kv.set(key, value);
    }
    const asUser = vi
      .spyOn(ctx, "asUser")
      .mockRejectedValue(new Error("The bucket is gone"));
    const send = vi
      .spyOn(ctx.notify, "send")
      .mockResolvedValue({ delivered: 1 } as never);
    const backups = createBackups(ctx);
    await backups.restoreSchedules();
    return { ctx, rows, asUser, send, backups };
  }

  it("gives setups saved before a schedule, runs as the owner and says when it fails", async () => {
    const { rows, asUser, send } = await setUp({
      "backup:user-1": config,
      "backup:user-2": { ...config, schedule: "off" },
    });
    expect(rows).toMatchObject([
      { item: "user-1", nextRunAt: "2027-01-01T02:00:00.000Z" },
    ]);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(asUser).toHaveBeenCalledOnce();
    expect(asUser).toHaveBeenCalledWith("user-1", expect.any(Function));
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        body: "The bucket is gone",
        audience: { userId: "user-1" },
      }),
    );
    expect(rows[0].nextRunAt).toBe("2027-01-02T02:00:00.000Z");
  });

  it("forgets the schedule with the setup", async () => {
    const { ctx, rows, asUser, backups } = await setUp({
      "backup:user-1": config,
      "backup:user-2": config,
    });
    await backups.remove("user-1");
    expect(rows.map((row) => row.item)).toEqual(["user-2"]);
    await ctx.kv.delete("backup:user-2");
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(asUser).not.toHaveBeenCalled();
    expect(rows).toEqual([]);
  });
});

describe("changing the setup while a backup runs", () => {
  let s3: Awaited<ReturnType<typeof startFakeS3>>;

  beforeEach(async () => {
    s3 = await startFakeS3();
    state.settings.set(
      "backup_private_endpoint_allowlist",
      JSON.stringify(["127.0.0.1"]),
    );
  });
  afterEach(() => s3.close());

  async function runWhile(
    change: (backups: ReturnType<typeof createBackups>) => Promise<unknown>,
    fails = false,
  ) {
    const mock = createMockCtx({
      pluginId: manifest.id,
      manifest,
      capabilities: manifest.capabilities,
    });
    const backups = createBackups(await featureContextOf(mock));
    await backups.save("user-1", {
      s3: { endpoint: s3.endpoint, bucket: s3.bucket, ...FAKE_KEYS },
      passphrase: "long enough",
      keep: 5,
    });
    vi.spyOn(mock.ctx.hosts, "exportMany").mockImplementation(async () => {
      await change(backups);
      if (fails) throw new Error("export failed");
      return { hosts: [{ name: "web" }] };
    });
    await backups.run("user-1").catch(() => {});
    return backups.view("user-1");
  }

  it.each([
    ["success", false],
    ["failed", true],
  ])("keeps the new settings after a %s", async (lastStatus, fails) => {
    const view = await runWhile(
      (backups) => backups.save("user-1", { keep: 30, schedule: "daily" }),
      fails,
    );
    expect(view).toMatchObject({ keep: 30, schedule: "daily", lastStatus });
  });

  it.each([
    ["success", false],
    ["failure", true],
  ])("stays removed after a %s", async (_name, fails) => {
    expect(
      await runWhile((backups) => backups.remove("user-1"), fails),
    ).toBeNull();
  });
});
