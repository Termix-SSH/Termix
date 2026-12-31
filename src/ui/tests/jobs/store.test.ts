import { afterEach, describe, expect, it, vi } from "vitest";
import { createJobsStore, type ClientJob } from "@/jobs/store";
import {
  barJobs,
  DONE_FOR_MS,
  jobDetail,
  jobTitle,
  nextBarChange,
  SHOW_AFTER_MS,
} from "@/jobs/job-text";
import type { PublicJob } from "../../../types/jobs/types.js";

function fakeEvents() {
  const handlers = new Map<string, (data: unknown) => void>();
  const wanted: string[] = [];
  return {
    wanted,
    send: (event: string, data: unknown) => handlers.get(event)?.(data),
    client: {
      want: (topic: string) => {
        wanted.push(topic);
        return () => undefined;
      },
      on: (event: string, handler: (data: unknown) => void) => {
        handlers.set(event, handler);
        return () => handlers.delete(event);
      },
      onStatus: () => () => undefined,
      stop: () => undefined,
    },
  };
}

function job(id: string, patch: Partial<PublicJob> = {}): PublicJob {
  return {
    id,
    kind: "file-copy",
    title: { key: "jobs.title.copying", params: { name: "a.txt" } },
    detail: null,
    hostIds: [1],
    percent: 10,
    progress: null,
    etaSeconds: null,
    state: "running",
    startedAt: new Date().toISOString(),
    endedAt: null,
    can: { stop: true, retry: false, cleanup: false },
    link: null,
    seen: false,
    ...patch,
  };
}

function setup() {
  const events = fakeEvents();
  const api = {
    list: vi.fn(async () => []),
    act: vi.fn(async () => {}),
    setSpeed: vi.fn(async () => {}),
  };
  const store = createJobsStore({ events: events.client, api });
  store.start();
  return { events, api, store };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createJobsStore", () => {
  it("asks for the jobs topic and follows snapshots and changes", () => {
    const { events, store } = setup();
    expect(events.wanted).toEqual(["jobs"]);
    events.send("jobs-snapshot", [job("a"), job("b")]);
    expect(
      store
        .list()
        .map((item) => item.id)
        .sort(),
    ).toEqual(["a", "b"]);

    events.send("jobs", [job("a", { percent: 50 })]);
    expect(store.list().find((item) => item.id === "a")?.percent).toBe(50);

    events.send("jobs-removed", ["b"]);
    expect(store.list().map((item) => item.id)).toEqual(["a"]);

    events.send("jobs-snapshot", [job("c")]);
    expect(store.list().map((item) => item.id)).toEqual(["c"]);
  });

  it("resolves transfer waiters from the shared stream and a completed snapshot", async () => {
    const { events, store } = setup();
    const waiting = store.waitForEnd("copy");
    events.send("jobs", [job("copy", { state: "done" })]);
    await waiting;
    await store.waitForEnd("copy");
    const removed = store.waitForEnd("other");
    events.send("jobs-removed", ["other"]);
    await expect(removed).rejects.toThrow();
  });

  it("clears jobs and invalidates in-flight history when switching accounts", async () => {
    const { events, store, api } = setup();
    events.send("jobs", [job("old")]);
    api.list.mockResolvedValueOnce([job("old")] as never);
    const load = store.reload();
    const waiting = store.waitForEnd("old");
    store.stop();
    store.start();
    await expect(waiting).rejects.toThrow();
    await load;
    expect(store.list()).toEqual([]);
  });

  it("keeps when this window first heard of a job across updates", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { events, store } = setup();
    events.send("jobs", [job("a")]);
    vi.setSystemTime(1_005_000);
    events.send("jobs", [job("a", { state: "done" })]);
    const [item] = store.list();
    expect(item.receivedAt).toBe(1_000_000);
    expect(item.endedReceivedAt).toBe(1_005_000);
  });

  it("runs local jobs with stop, progress and a guessed time left", () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { store } = setup();
    const stop = vi.fn();
    const handle = store.startLocal({
      kind: "file-upload",
      title: { key: "jobs.title.uploading", params: { name: "x" } },
      stop,
    });
    expect(store.hasLocalRunning()).toBe(true);

    handle.update({ progress: { done: 0, total: 1000, unit: "bytes" } });
    vi.setSystemTime(1000);
    handle.update({ progress: { done: 100, total: 1000, unit: "bytes" } });
    const running = store.list()[0];
    expect(running.percent).toBe(10);
    expect(running.etaSeconds).toBe(9);

    void store.act(handle.id, "stop");
    expect(stop).toHaveBeenCalled();
    handle.stopped();
    expect(store.list()[0].state).toBe("stopped");
    expect(store.hasLocalRunning()).toBe(false);

    handle.done();
    expect(store.list()[0].state).toBe("stopped");
  });

  it("changes the speed of local and server jobs", async () => {
    const { store, events, api } = setup();
    const setSpeed = vi.fn(async () => {});
    const local = store.startLocal({
      kind: "file-upload",
      title: { key: "x" },
      setSpeed,
    });
    const plain = store.startLocal({ kind: "x", title: { key: "x" } });
    const limitOf = (id: string) =>
      store.list().find((item) => item.id === id)?.speedLimit;
    expect(limitOf(local.id)).toBeNull();
    expect(limitOf(plain.id)).toBeUndefined();
    await store.setSpeed(local.id, 1024);
    expect(setSpeed).toHaveBeenCalledWith(1024);
    expect(limitOf(local.id)).toBe(1024);

    setSpeed.mockRejectedValueOnce(new Error("offline"));
    await expect(store.setSpeed(local.id, 0)).rejects.toThrow("offline");
    expect(limitOf(local.id)).toBe(1024);
    local.done();
    expect(limitOf(local.id)).toBeUndefined();

    events.send("jobs", [job("a")]);
    await store.setSpeed("a", null);
    expect(api.setSpeed).toHaveBeenCalledWith("a", null);
  });

  it("marks a server job seen right away and tells the server", async () => {
    const { events, api, store } = setup();
    events.send("jobs", [job("a", { state: "failed" })]);
    await store.act("a", "seen");
    expect(store.list()[0].seen).toBe(true);
    expect(api.act).toHaveBeenCalledWith("a", "seen");
  });

  it("keeps only the last 20 finished jobs", () => {
    const { events, store } = setup();
    const list = Array.from({ length: 25 }, (_, i) =>
      job(`j${i}`, {
        state: "done",
        endedAt: new Date(1000 + i).toISOString(),
      }),
    );
    events.send("jobs", list);
    expect(store.list()).toHaveLength(20);
    expect(store.list().some((item) => item.id === "j0")).toBe(false);
  });
});

function client(patch: Partial<ClientJob>): ClientJob {
  return {
    ...job("x"),
    local: false,
    receivedAt: 0,
    endedReceivedAt: null,
    startedAt: new Date(0).toISOString(),
    ...patch,
  };
}

describe("barJobs", () => {
  it("hides quick jobs, shows done ones for a while and failures until seen", () => {
    const quick = client({ id: "quick" });
    expect(barJobs([quick], SHOW_AFTER_MS - 1).running).toHaveLength(0);
    expect(barJobs([quick], SHOW_AFTER_MS).running).toHaveLength(1);

    const flash = client({
      id: "flash",
      state: "done",
      endedReceivedAt: SHOW_AFTER_MS - 10,
    });
    expect(barJobs([flash], SHOW_AFTER_MS).recent).toHaveLength(0);

    const slow = client({ id: "slow", state: "done", endedReceivedAt: 5000 });
    expect(barJobs([slow], 5000 + DONE_FOR_MS - 1).recent).toHaveLength(1);
    expect(barJobs([slow], 5000 + DONE_FOR_MS).recent).toHaveLength(0);

    const failed = client({ id: "f", state: "failed", endedReceivedAt: 10 });
    expect(barJobs([failed], 999_999).failed).toHaveLength(1);
    expect(barJobs([{ ...failed, seen: true }], 999_999).failed).toHaveLength(
      0,
    );
  });

  it("says when the bar has to look again", () => {
    const running = client({ id: "r" });
    expect(nextBarChange([running], 10)).toBe(SHOW_AFTER_MS);
    const done = client({ id: "d", state: "done", endedReceivedAt: 2000 });
    expect(nextBarChange([done], 2500)).toBe(2000 + DONE_FOR_MS);
    expect(nextBarChange([], 0)).toBeNull();
  });
});

describe("job text", () => {
  const t = (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key;

  it("prefers the detail, then progress with time left", () => {
    const base = client({});
    expect(jobTitle(t as never, base)).toBe(
      'jobs.title.copying {"name":"a.txt"}',
    );
    expect(
      jobDetail(t as never, {
        ...base,
        detail: { key: "jobs.detail.cleaned" },
      }),
    ).toBe("jobs.detail.cleaned");
    const text = jobDetail(t as never, {
      ...base,
      progress: { done: 1024, total: 2048, unit: "bytes" },
      etaSeconds: 90,
    });
    expect(text).toContain("jobs.detail.withLeft");
    expect(text).toContain("jobs.left.minutes");
    expect(jobDetail(t as never, { ...base, state: "done" })).toBeNull();
  });
});
