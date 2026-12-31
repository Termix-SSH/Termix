// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSavedSchedules } from "../fixtures/saved-schedules.js";
import { FAKE_KEYS, startFakeS3 } from "../fixtures/fake-s3.js";
import {
  fillSqlite,
  makeServer,
  openSqlite,
  PASSPHRASE,
  runAs,
  writeFiles,
  type TestServer,
} from "./support.js";

// Whole servers or bundles are made here, slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const state = vi.hoisted(() => ({
  live: null as unknown,
  settings: new Map<string, string>(),
  rows: [] as unknown[],
  alerts: [] as Array<{
    title: string;
    context?: Record<string, string>;
  }>,
  audits: [] as Array<Record<string, unknown>>,
  jobs: [] as Array<{ ownerId: string; ended: string }>,
}));

vi.mock("../../database/db/connection.js", () => ({
  getSqlite: () => state.live,
  getDb: () => null,
}));
vi.mock("../../database/repositories/factory.js", async () => {
  const { fakeScheduleRepository } =
    await import("../fixtures/saved-schedules.js");
  const repository = () => fakeScheduleRepository(state.rows as never[]);
  return {
    createCurrentSettingsRepository: () => ({
      get: async (key: string) => state.settings.get(key) ?? null,
      set: async (key: string, value: string) =>
        void state.settings.set(key, value),
    }),
    createCurrentSavedScheduleRepository: repository,
  };
});
vi.mock("../../plugins/ctx-notify.js", () => ({
  resolveAudience: async () => ["admin"],
}));
vi.mock("../../notify/core-notify.js", () => ({
  sendCoreAlert: async (alert: never) => void state.alerts.push(alert),
}));
vi.mock("../../audit/audit-logger.js", () => ({
  logAudit: async (entry: Record<string, unknown>) =>
    void state.audits.push(entry),
  getAuditUsername: async (id: string) => id,
}));
vi.mock("../../jobs/jobs.js", () => ({
  jobs: {
    start: (input: { ownerId: string }) => {
      const job = { ownerId: input.ownerId, ended: "" };
      const end = (how: string) => () => (job.ended = how);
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

const schedule = await import("../../server-backup/schedule.js");
const backups = await import("../../server-backup/backups.js");
const { readHistory } = await import("../../server-backup/history.js");
const { PRIVATE_HOSTS_KEY } = await import("../../network/s3/destination.js");

let server: TestServer;
let s3: Awaited<ReturnType<typeof startFakeS3>>;

const destination = () => ({
  endpoint: s3.endpoint,
  bucket: s3.bucket,
  prefix: "termix",
  accessKeyId: FAKE_KEYS.accessKeyId,
  secretAccessKey: FAKE_KEYS.secretAccessKey,
});
const settings = (over: Record<string, unknown> = {}) => ({
  schedule: "daily",
  hour: 3,
  zone: "America/Chicago",
  keep: 2,
  passphrase: PASSPHRASE,
  ...over,
});
const run = (dueAt = new Date()) =>
  schedule.scheduledBackup(
    { item: "server", dueAt, signal: new AbortController().signal },
    1,
  );
const folder = () => path.join(server.dir, "backups", "server");
const files = () =>
  fs.readdirSync(folder()).filter((name) => name.endsWith(".tmxbackup"));

beforeEach(async () => {
  state.settings.clear();
  state.rows.length = 0;
  state.alerts.length = 0;
  state.audits.length = 0;
  state.jobs.length = 0;
  server = makeServer();
  runAs(server);
  await fillSqlite(server);
  writeFiles(server);
  fs.rmSync(path.join(folder(), "older.tmxbackup"));
  state.live = openSqlite(server) as Database.Database;
  s3 = await startFakeS3();
  state.settings.set(PRIVATE_HOSTS_KEY, JSON.stringify(["127.0.0.1"]));
});

afterEach(async () => {
  (state.live as Database.Database).close();
  await s3.close();
  fs.rmSync(server.dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("when the next backup runs", () => {
  it("stays at 3 AM Central across both daylight saving changes", async () => {
    vi.useFakeTimers({
      now: new Date("2027-03-12T12:00:00Z"),
      toFake: [
        "Date",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
      ],
    });
    const { savedSchedules } = fakeSavedSchedules();
    const ran: string[] = [];
    const { schedule: saved, stop } = savedSchedules.register("backup-test", {
      run: ({ dueAt }) => ran.push(dueAt.toISOString()),
      missed: "run",
      jitterMs: 0,
    });
    const timing = schedule.backupTiming({
      schedule: "daily",
      hour: 3,
      zone: "America/Chicago",
    })!;

    expect(await saved.set("server", timing)).toBe("2027-03-13T09:00:00.000Z");
    await vi.advanceTimersByTimeAsync(3 * 24 * 60 * 60_000);
    vi.setSystemTime(new Date("2027-11-05T12:00:00Z"));
    await saved.remove("server");
    await saved.set("server", timing);
    await vi.advanceTimersByTimeAsync(3 * 24 * 60 * 60_000);
    await stop();

    expect(ran).toEqual([
      // CST, then CDT from March 14
      "2027-03-13T09:00:00.000Z",
      "2027-03-14T08:00:00.000Z",
      "2027-03-15T08:00:00.000Z",
      // CDT, then CST from November 7
      "2027-11-06T08:00:00.000Z",
      "2027-11-07T09:00:00.000Z",
      "2027-11-08T09:00:00.000Z",
    ]);
  });

  it("runs weekly on Sunday, and not at all when off", () => {
    expect(
      schedule.backupTiming({ schedule: "weekly", hour: 5, zone: "UTC" }),
    ).toEqual({ cron: "0 5 * * 0", zone: "UTC" });
    expect(
      schedule.backupTiming({ schedule: "off", hour: 5, zone: "UTC" }),
    ).toBeNull();
  });
});

describe("saving the schedule", () => {
  it("seals the secrets and never sends them back", async () => {
    const saved = await schedule.saveSchedule(
      settings({ s3: destination() }),
      "admin",
    );
    const stored = state.settings.get(schedule.SCHEDULE_KEY)!;
    expect(stored).not.toContain(PASSPHRASE);
    expect(stored).not.toContain(FAKE_KEYS.secretAccessKey);
    const view = schedule.scheduleView(saved);
    expect(view).toMatchObject({ hasPassphrase: true, keep: 2 });
    expect(JSON.stringify(view)).not.toContain("Sealed");
    expect(view.s3).toMatchObject({ prefix: "termix/", pathStyle: true });

    // Left out, they stay.
    const again = await schedule.saveSchedule(
      {
        schedule: "weekly",
        hour: 4,
        s3: { ...destination(), secretAccessKey: "" },
      },
      "admin",
    );
    expect(again.passphraseSealed).toBe(saved.passphraseSealed);
    expect(again.s3!.secretSealed).toBeTruthy();
    expect(again.zone).toBe("America/Chicago");
    expect(
      (await schedule.saveSchedule(settings({ s3: null }), "admin")).s3,
    ).toBeNull();
  });

  it("wants the secret again for another endpoint", async () => {
    await schedule.saveSchedule(settings({ s3: destination() }), "admin");
    await expect(
      schedule.saveSchedule(
        settings({
          s3: {
            ...destination(),
            endpoint: "http://elsewhere.example",
            secretAccessKey: "",
          },
        }),
        "admin",
      ),
    ).rejects.toThrow("Enter the secret access key");
  });

  it("refuses a bucket that does not answer, and bad values", async () => {
    await expect(
      schedule.saveSchedule(
        settings({ s3: { ...destination(), bucket: "missing" } }),
        "admin",
      ),
    ).rejects.toMatchObject({ problem: "noBucket" });
    state.settings.delete(PRIVATE_HOSTS_KEY);
    await expect(
      schedule.saveSchedule(settings({ s3: destination() }), "admin"),
    ).rejects.toMatchObject({ problem: "privateAddress" });
    await expect(
      schedule.saveSchedule(settings({ zone: "Mars/Base" }), "admin"),
    ).rejects.toThrow("time zone");
    await expect(
      schedule.saveSchedule(settings({ passphrase: undefined }), "admin"),
    ).rejects.toMatchObject({ code: "passphrase" });
    await expect(
      schedule.saveSchedule(settings({ keep: 0 }), "admin"),
    ).rejects.toThrow("Keep");
    expect(state.settings.has(schedule.SCHEDULE_KEY)).toBe(false);
  });
});

describe("a scheduled backup", () => {
  it("is checked, copied to the bucket and pruned in both places", async () => {
    await schedule.saveSchedule(settings({ s3: destination() }), "admin");
    s3.objects.set(
      "termix/termix-1-20200101-000000-ffffffff.tmxbackup",
      Buffer.from("another server"),
    );
    // One of another server that shares the folder.
    const other = "termix-1-20200101-000000-ffffffff.tmxbackup";
    fs.mkdirSync(folder(), { recursive: true });
    fs.writeFileSync(path.join(folder(), other), "another server");
    for (let i = 0; i < 3; i++) {
      vi.useFakeTimers({ now: Date.UTC(2027, 0, 1 + i), toFake: ["Date"] });
      await run();
    }
    vi.useRealTimers();

    const history = await readHistory();
    expect(history.map(({ ok, copy }) => [ok, copy])).toEqual([
      [true, "ok"],
      [true, "ok"],
      [true, "ok"],
    ]);
    expect(files()).toHaveLength(3);
    expect(files()).toContain(other);
    const id = backups.instanceId();
    const mine = [...s3.objects.keys()].filter((key) => key.includes(id));
    expect(mine).toHaveLength(2);
    expect(
      s3.objects.has("termix/termix-1-20200101-000000-ffffffff.tmxbackup"),
    ).toBe(true);
    expect(s3.objects.get(`termix/${history[0].name}`)!.length).toBe(
      history[0].size,
    );
    expect(state.alerts).toEqual([]);
    expect(state.audits.map((entry) => entry.action)).toEqual(
      Array(3).fill("scheduled_server_backup"),
    );
    expect(state.jobs.map((job) => job.ended)).toEqual(Array(3).fill("done"));
    // Nothing stays of the check.
    expect(
      fs.readdirSync(path.join(server.dir, ".restore")),
    ).not.toContainEqual(expect.stringMatching(/^verify-/));
  });

  it("alerts admins when the copy fails, and again once it works", async () => {
    await schedule.saveSchedule(settings({ s3: destination() }), "admin");
    s3.objects.clear();
    s3.state.fail = 99;
    await run();
    expect((await readHistory())[0]).toMatchObject({
      ok: false,
      copy: "failed",
      problem: "refused",
    });
    expect(files()).toHaveLength(1);
    expect(state.alerts.at(-1)?.context).toEqual({
      problemKey: "termix:server-backup",
    });

    s3.state.fail = 0;
    await run();
    expect(state.alerts.at(-1)?.context).toEqual({
      resolvesKey: "termix:server-backup",
    });
  }, 30_000);

  it("alerts when it was missed, and still runs", async () => {
    await schedule.saveSchedule(settings(), "admin");
    await run(new Date(Date.now() - 5 * 60 * 60_000));
    expect(state.alerts.map((alert) => alert.title)).toEqual([
      "A scheduled server backup was missed",
    ]);
    expect((await readHistory())[0].ok).toBe(true);
  });

  it("alerts when it cannot start", async () => {
    await schedule.saveSchedule(settings(), "admin");
    const stored = JSON.parse(state.settings.get(schedule.SCHEDULE_KEY)!);
    stored.passphraseSealed = "sysenc:v1:AAAA:AAAA:AAAA";
    state.settings.set(schedule.SCHEDULE_KEY, JSON.stringify(stored));
    await run();
    expect((await readHistory())[0]).toMatchObject({
      ok: false,
      problem: "passphrase",
    });
    expect(state.alerts).toHaveLength(1);
  });

  it("notes one the server stopped in the middle of", async () => {
    fs.writeFileSync(
      path.join(server.dir, "backups", "running.json"),
      JSON.stringify({
        at: "2027-01-01T09:00:00.000Z",
        trigger: "schedule",
        name: "termix-x.tmxbackup",
      }),
    );
    fs.writeFileSync(path.join(folder(), "termix-x.tmxbackup.part"), "half");
    await schedule.saveSchedule(settings(), "admin");
    await schedule.startServerBackupSchedule();

    expect((await readHistory())[0]).toMatchObject({
      ok: false,
      problem: "interrupted",
    });
    expect(fs.readdirSync(folder())).toEqual([]);
    expect(await schedule.nextBackupAt()).toMatch(/T0[89]:00:00/);

    await schedule.forgetNextBackup();
    expect(await schedule.nextBackupAt()).toBeNull();
  });

  it("leaves one alone that someone started before it looked", async () => {
    fs.writeFileSync(
      path.join(server.dir, "backups", "running.json"),
      JSON.stringify({
        at: "2027-01-01T09:00:00.000Z",
        trigger: "schedule",
        name: "termix-x.tmxbackup",
      }),
    );
    fs.writeFileSync(path.join(folder(), "termix-x.tmxbackup.part"), "half");
    const { name, finished } = await backups.startBackup({
      ownerId: "admin",
      passphrase: PASSPHRASE,
      recordings: false,
      outsideKeys: false,
    });
    await schedule.startServerBackupSchedule();
    await finished;

    expect(fs.readdirSync(folder())).toEqual([name]);
    expect(await readHistory()).toMatchObject([
      { name, ok: true },
      { problem: "interrupted" },
    ]);
  });
});

describe("the backup folder", () => {
  it("can be set by env, but not inside the data folder", () => {
    const other = path.join(path.dirname(server.dir), "elsewhere");
    vi.stubEnv("TERMIX_BACKUP_DIR", other);
    expect(backups.backupFolder()).toBe(other);
    vi.stubEnv("TERMIX_BACKUP_DIR", path.join(server.dir, "backups", "mine"));
    expect(backups.backupFolder()).toBe(
      path.join(server.dir, "backups", "mine"),
    );
    vi.stubEnv("TERMIX_BACKUP_DIR", path.join(server.dir, "ssl"));
    expect(backups.backupFolder()).toBe(folder());
  });
});
