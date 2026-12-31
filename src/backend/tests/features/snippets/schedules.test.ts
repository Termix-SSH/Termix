import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRunStore } from "../../../features/snippets/runs.js";
import {
  createSnippetSchedules,
  type ScheduleWorld,
  type SnippetScheduleRow,
} from "../../../features/snippets/schedules.js";
import {
  checkRepeat,
  parseSchedule,
  scheduleTiming,
} from "../../../features/snippets/schedule-timing.js";
import { createSnippetRepository } from "../../../features/snippets/repository.js";
import { createSecretStore } from "../../../features/snippets/secrets.js";
import {
  snippetAccess,
  snippetFolders,
  snippets,
  snippetSchedules,
  snippetSecrets,
} from "../../../features/snippets/tables.js";
import {
  clearApprovalPolicies,
  provideApprovalPolicy,
} from "../../../operations/approvals.js";
import { nextRun } from "../../../schedule/timing.js";
import type { ScheduleInput } from "../../../../types/snippets/schedules.js";
import { featureDbOf } from "../../fixtures/feature-context.js";
import { fakeSavedSchedules } from "../../fixtures/saved-schedules.js";
import type { TestDb } from "../../../plugins/sdk/testing.js";
import { createFeatureDb } from "./helpers.js";

let db: TestDb;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-10T12:00:00Z"));
  vi.spyOn(Math, "random").mockReturnValue(0);
  db = await createFeatureDb();
  for (const user of ["owner", "other"]) {
    db.sqlite
      .prepare("INSERT INTO users (id, username) VALUES (?, ?)")
      .run(user, user);
  }
});

afterEach(() => {
  clearApprovalPolicies();
  vi.useRealTimers();
  vi.restoreAllMocks();
  db.close();
});

interface Setup {
  rows?: Parameters<typeof fakeSavedSchedules>[0];
}

/** The real repository and scheduler; people, hosts and SSH are made up. */
async function setup({ rows }: Setup = {}) {
  const feature = await featureDbOf("snippets", db.database);
  const scheduler = fakeSavedSchedules(rows);
  const state = {
    users: {} as Record<string, "ok" | "gone" | "disabled" | "locked">,
    noEdit: new Set<number>(),
    permission: true,
    exit: 0,
    offline: new Set<number>(),
    actor: "",
  };
  const hosts = [
    { id: 1, name: "web1", ip: "10.0.0.1", folder: "prod", tags: "web" },
    { id: 2, name: "web2", ip: "10.0.0.2", folder: "prod / eu", tags: "" },
    { id: 3, name: "lab", ip: "10.0.0.3", folder: "lab", tags: "web,lab" },
  ];
  const sent: any[] = [];
  let stop = async () => {};
  const audits: any[] = [];
  const ctx: any = {
    db: feature,
    log: { info() {}, warn() {}, error() {}, debug() {} },
    schedule: {
      saved: (name: string, options: any) => {
        const registered = scheduler.savedSchedules.register(name, options);
        stop = registered.stop;
        return registered.schedule;
      },
    },
    asUser: async (userId: string, fn: () => unknown) => {
      state.actor = userId;
      return fn();
    },
    rbac: { hasFor: async () => state.permission },
    secrets: {
      seal: async (value: string) => `sealed:${value}`,
      unseal: async (value: string) => value.slice("sealed:".length),
    },
    hosts: {
      list: async () => hosts,
      get: async (id: number) => hosts.find((h) => h.id === id) ?? null,
      checkAccess: async (id: number) => ({
        hasAccess: !state.noEdit.has(id),
      }),
      withAccess: async (ids: Iterable<number>) =>
        new Set([...ids].filter((id) => !state.noEdit.has(id))),
    },
    notify: {
      send: async (notification: unknown) => {
        sent.push(notification);
        return { recipients: 1, delivered: 1 };
      },
    },
    audit: {
      record: async (entry: unknown) => {
        audits.push(entry);
      },
    },
  };
  const repo = createSnippetRepository(
    feature,
    feature.define(snippets) as never,
    feature.define(snippetFolders) as never,
    feature.define(snippetAccess) as never,
  );
  const secrets = createSecretStore(
    ctx,
    feature.define(snippetSecrets) as never,
  );
  const jobs = {
    start: vi.fn(() => ({
      id: "job",
      update() {},
      done() {},
      fail() {},
      stopped() {},
    })),
  };
  const runs = createRunStore(undefined, jobs as never);
  const execute = vi.fn(
    async (_c: any, _u: string, _content: string, hostId: number) =>
      state.offline.has(hostId)
        ? { status: 502, body: { error: "Cannot reach the host" } }
        : {
            status: 200,
            body: {
              success: state.exit === 0,
              exitCode: state.exit,
              output: "ran",
            },
          },
  );
  const world: ScheduleWorld = {
    user: async (id) => state.users[id] ?? "ok",
    sshHosts: async (ids) => ids,
  };
  const schedules = createSnippetSchedules({
    ctx,
    table: feature.define<SnippetScheduleRow>(snippetSchedules),
    repo,
    secrets,
    runs,
    world,
    execute: execute as never,
  });

  /** Lets the scheduler look once and whatever is due finish. */
  async function tick() {
    await scheduler.savedSchedules.tick();
    await vi.advanceTimersByTimeAsync(50);
  }
  return {
    state,
    repo,
    schedules,
    runs,
    execute,
    sent,
    audits,
    tick,
    scheduler,
    stop: () => stop(),
  };
}

const input = (
  snippetId: number,
  changes: Partial<ScheduleInput> = {},
): ScheduleInput => ({
  snippetId,
  target: { type: "hosts", hostIds: [1] },
  repeat: { kind: "every", minutes: 5 },
  zone: "America/Chicago",
  inputValues: {},
  timeLimitMinutes: 10,
  enabled: true,
  ...changes,
});

const minutes = (n: number) => vi.advanceTimersByTimeAsync(n * 60_000);

describe("schedule times", () => {
  const next = (repeat: ScheduleInput["repeat"], after: string) =>
    nextRun(
      scheduleTiming(repeat, "America/Chicago"),
      new Date(after),
    )!.toISOString();

  it("keeps the local time across daylight saving", () => {
    const daily = { kind: "daily", hour: 6, minute: 0 } as const;
    expect(next(daily, "2027-03-13T13:00:00Z")).toBe(
      "2027-03-14T11:00:00.000Z",
    );
    expect(next(daily, "2027-11-06T13:00:00Z")).toBe(
      "2027-11-07T12:00:00.000Z",
    );
  });

  it("runs a skipped local time once, and a repeated one once", () => {
    const skipped = { kind: "daily", hour: 2, minute: 30 } as const;
    const spring = next(skipped, "2027-03-14T06:00:00Z");
    expect(spring.startsWith("2027-03-14T08:")).toBe(true);
    const repeated = { kind: "daily", hour: 1, minute: 30 } as const;
    const first = next(repeated, "2027-11-07T05:00:00Z");
    expect(first).toBe("2027-11-07T06:30:00.000Z");
    expect(next(repeated, first)).toBe("2027-11-08T07:30:00.000Z");
  });

  it("works weekly", () => {
    expect(
      next(
        { kind: "weekly", days: [1], hour: 9, minute: 15 },
        "2027-01-10T12:00:00Z",
      ),
    ).toBe("2027-01-11T15:15:00.000Z");
  });

  it("refuses runs closer than 5 minutes and bad lines", () => {
    const zone = "UTC";
    expect(() => checkRepeat({ kind: "every", minutes: 4 }, zone)).toThrow(
      "5 minutes",
    );
    expect(() =>
      checkRepeat({ kind: "cron", line: "* * * * *" }, zone),
    ).toThrow("5 minutes");
    expect(() =>
      checkRepeat({ kind: "cron", line: "0,1 3 * * *" }, zone),
    ).toThrow("5 minutes");
    expect(() => checkRepeat({ kind: "cron", line: "nope" }, zone)).toThrow(
      "cron",
    );
    expect(() =>
      checkRepeat({ kind: "cron", line: "*/15 * * * 1-5" }, zone),
    ).not.toThrow();
  });

  it("parses a request and refuses bad ones", () => {
    const good = {
      snippetId: 1,
      target: { type: "tag", tag: " web " },
      repeat: { kind: "weekly", days: [5, 1, 5], hour: 1, minute: 0 },
      zone: "UTC",
      inputValues: { INPUT_1: "x", other: "y" },
    };
    expect(parseSchedule(good)).toEqual({
      input: {
        ...good,
        target: { type: "tag", tag: "web" },
        repeat: { kind: "weekly", days: [1, 5], hour: 1, minute: 0 },
        inputValues: { INPUT_1: "x" },
        timeLimitMinutes: 10,
        enabled: true,
      },
    });
    for (const bad of [
      null,
      { ...good, snippetId: 0 },
      { ...good, target: { type: "hosts", hostIds: [] } },
      { ...good, repeat: { kind: "daily", hour: 24, minute: 0 } },
      { ...good, zone: "" },
      { ...good, timeLimitMinutes: 0 },
    ]) {
      expect(parseSchedule(bad)).toHaveProperty("error");
    }
  });
});

describe("scheduled runs", () => {
  async function scheduled(
    changes: Partial<ScheduleInput> = {},
    content = "uptime",
    user = "owner",
  ) {
    const s = await setup();
    const snippet = await s.repo.createSnippet("owner", {
      name: "Uptime",
      content,
    });
    if (user !== "owner") {
      db.sqlite
        .prepare(
          "INSERT INTO p_snippets_snippet_access (snippet_id, user_id, granted_by) VALUES (?, ?, 'owner')",
        )
        .run(snippet.id, user);
    }
    const row = await s.schedules.create(
      user,
      input(snippet.id, changes),
      snippet,
    );
    return { ...s, snippet, row };
  }

  const state = async (s: Awaited<ReturnType<typeof scheduled>>) =>
    s.schedules.view((await s.schedules.find(s.row.id))!);

  it("runs on time as its person and shows in Runs as scheduled", async () => {
    const s = await scheduled();
    await s.tick();
    expect(s.execute).not.toHaveBeenCalled();
    await minutes(5);
    await s.tick();
    expect(s.execute).toHaveBeenCalledTimes(1);
    expect(s.state.actor).toBe("owner");
    expect(s.runs.list("owner")[0]).toMatchObject({
      scheduleId: s.row.id,
      state: "done",
    });
    expect((await state(s)).lastState).toBe("ok");
    expect(s.sent).toEqual([]);
  });

  it("does not make up a run the server slept through", async () => {
    const first = await scheduled();
    // A restart two hours later, over the same rows.
    vi.setSystemTime(new Date("2027-01-10T14:00:00Z"));
    const rows = first.scheduler.rows;
    await first.stop();
    const again = await setup({ rows: [...rows] });
    await again.schedules.restore();
    await again.tick();
    expect(again.execute).not.toHaveBeenCalled();
    await minutes(5);
    await again.tick();
    expect(again.execute).toHaveBeenCalledTimes(1);
  });

  it("skips a run while the last one is still going", async () => {
    const s = await scheduled();
    let finish!: () => void;
    s.execute.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({
              status: 200,
              body: { success: true, exitCode: 0, output: "" },
            });
        }),
    );
    await minutes(5);
    await s.tick();
    await minutes(5);
    await s.tick();
    expect(s.execute).toHaveBeenCalledTimes(1);
    finish();
  });

  it("alerts once when it starts failing and once when it works again", async () => {
    const s = await scheduled({ target: { type: "folder", folder: "prod" } });
    s.state.offline.add(2);
    await minutes(5);
    await s.tick();
    await minutes(5);
    await s.tick();
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]).toMatchObject({
      severity: "warning",
      audience: { userId: "owner" },
      body: "web2: Cannot reach the host",
    });
    s.state.offline.clear();
    await minutes(5);
    await s.tick();
    expect(s.sent).toHaveLength(2);
    expect(s.sent[1].context.resolvesKey).toBe(s.sent[0].context.problemKey);
  });

  it("looks up a folder or tag at run time", async () => {
    const s = await scheduled({ target: { type: "tag", tag: "web" } });
    s.state.noEdit.add(3);
    await minutes(5);
    await s.tick();
    expect(s.execute.mock.calls.map((call) => call[3])).toEqual([1]);
  });

  it.each([
    ["disabled", "turned off"],
    ["locked", "Sign in"],
  ] as const)("does not run for a %s user", async (status, reason) => {
    const s = await scheduled();
    s.state.users.owner = status;
    await minutes(5);
    await s.tick();
    expect(s.execute).not.toHaveBeenCalled();
    expect((await state(s)).lastError).toContain(reason);
    expect(s.runs.list("owner")[0].error).toContain(reason);
    expect(s.sent).toHaveLength(1);
  });

  it("fails when access to the host was taken away", async () => {
    const s = await scheduled();
    s.state.noEdit.add(1);
    await minutes(5);
    await s.tick();
    expect(s.execute).not.toHaveBeenCalled();
    expect((await state(s)).lastError).toContain("edit access");
  });

  it("fails without the snippets permission or a saved secret", async () => {
    const s = await scheduled({}, "echo {{TOKEN}}");
    await minutes(5);
    await s.tick();
    expect((await state(s)).lastError).toContain("TOKEN");
    s.state.permission = false;
    await minutes(5);
    await s.tick();
    expect((await state(s)).lastError).toContain("permission");
    expect(s.execute).not.toHaveBeenCalled();
  });

  it("follows approval rules", async () => {
    const s = await scheduled();
    provideApprovalPolicy(
      "rules",
      { id: "rules", capabilities: ["operations:approve"] } as never,
      () => ({ decision: "approve" }),
    );
    await minutes(5);
    await s.tick();
    expect(s.execute).not.toHaveBeenCalled();
  });

  it("runs your own snippet as it reads now", async () => {
    const s = await scheduled();
    await s.repo.updateSnippet("owner", s.snippet.id, { content: "df -h" });
    await minutes(5);
    await s.tick();
    expect(s.execute.mock.calls[0][2]).toBe("df -h");
    expect((await state(s)).newerVersion).toBe(false);
  });

  it("keeps another person's schedule on the command they set up", async () => {
    const s = await scheduled({}, "uptime", "other");
    await s.repo.updateSnippet("owner", s.snippet.id, {
      content: "rm -rf /tmp/x",
    });
    await minutes(5);
    await s.tick();
    expect(s.execute.mock.calls[0][1]).toBe("other");
    expect(s.execute.mock.calls[0][2]).toBe("uptime");
    expect((await state(s)).newerVersion).toBe(true);

    await s.schedules.useLatest(s.row, {
      content: "rm -rf /tmp/x",
      name: "Uptime",
    });
    await minutes(5);
    await s.tick();
    expect(s.execute.mock.calls[1][2]).toBe("rm -rf /tmp/x");
    expect((await state(s)).newerVersion).toBe(false);
  });

  it("keeps a linked desktop's copy of a shared snippet pinned too", async () => {
    const s = await scheduled();
    db.sqlite
      .prepare("UPDATE p_snippets_snippets SET shared_source = ?")
      .run(JSON.stringify({ ownerUsername: "boss", permissionLevel: "view" }));
    // What the next sync brings.
    db.sqlite
      .prepare("UPDATE p_snippets_snippets SET content = 'rm -rf /tmp/x'")
      .run();
    await minutes(5);
    await s.tick();
    expect(s.execute.mock.calls[0][2]).toBe("uptime");
    expect((await state(s)).newerVersion).toBe(true);
  });

  it("fails once the snippet is no longer shared", async () => {
    const s = await scheduled({}, "uptime", "other");
    db.sqlite.prepare("DELETE FROM p_snippets_snippet_access").run();
    await minutes(5);
    await s.tick();
    expect(s.execute).not.toHaveBeenCalled();
    expect((await state(s)).lastError).toContain("no longer shared");
  });

  it("removes itself once the snippet or its person is gone", async () => {
    const s = await scheduled();
    await s.repo.deleteSnippet("owner", s.snippet.id);
    await minutes(5);
    await s.tick();
    expect(await s.schedules.find(s.row.id)).toBeNull();
    expect(s.sent[0].body).toContain("deleted");

    const t = await scheduled();
    t.state.users.owner = "gone";
    await minutes(5);
    await t.tick();
    expect(await t.schedules.find(t.row.id)).toBeNull();
  });

  it("does nothing while turned off, and seals its input values", async () => {
    const s = await scheduled(
      { enabled: false, inputValues: { INPUT_1: "nginx" } },
      "systemctl status $INPUT_1",
    );
    await minutes(30);
    await s.tick();
    expect(s.execute).not.toHaveBeenCalled();
    expect(s.row.inputValues).toMatch(/^sealed:/);
    const on = await s.schedules.change(
      s.row,
      input(s.snippet.id, { inputValues: { INPUT_1: "nginx" } }),
    );
    await minutes(5);
    await s.tick();
    expect(s.execute).toHaveBeenCalledTimes(1);
    expect(on.enabled).toBe(true);
  });
});
