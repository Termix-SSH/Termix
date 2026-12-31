import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUserEvents } from "../../http/user-events.js";
import { createJobs, JOBS_TOPIC } from "../../jobs/jobs.js";

function fakeHub() {
  const hub = createUserEvents();
  const sent: Array<{ userId: string; event: string; data: unknown }> = [];
  const publish = hub.publish.bind(hub);
  hub.publish = (userId, topic, event, data) => {
    if (topic === JOBS_TOPIC) sent.push({ userId, event, data });
    publish(userId, topic, event, data);
  };
  return { hub, sent };
}

function setup(
  access: (userId: string, hostId: number) => boolean = () => true,
) {
  const { hub, sent } = fakeHub();
  const history = {
    start: vi.fn(async () => {}),
    end: vi.fn(async () => {}),
    reopen: vi.fn(async () => {}),
  };
  const jobs = createJobs({
    hub,
    history,
    canAccessHost: async (userId, hostId) => access(userId, hostId),
  });
  return { jobs, sent, history };
}

const base = {
  kind: "file-copy",
  featureId: "file-manager",
  title: { key: "jobs.title.copying", params: { name: "photos.zip" } },
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("jobs", () => {
  it("only lists a job to its owner", async () => {
    const { jobs } = setup();
    jobs.start({ ...base, ownerId: "alice" });
    expect(await jobs.list("alice")).toHaveLength(1);
    expect(await jobs.list("bob")).toHaveLength(0);
  });

  it("refuses to stop, retry or clean up someone else's job", async () => {
    const { jobs } = setup();
    const stop = vi.fn();
    const handle = jobs.start({ ...base, ownerId: "alice", stop });
    expect(await jobs.stop("bob", handle.id)).toBeNull();
    expect(await jobs.retry("bob", handle.id)).toBeNull();
    expect(await jobs.cleanup("bob", handle.id)).toBeNull();
    expect(jobs.seen("bob", handle.id)).toBe(false);
    expect(await jobs.get("bob", handle.id)).toBeNull();
    expect(stop).not.toHaveBeenCalled();
    expect(await jobs.stop("alice", handle.id)).toBe(true);
    expect(stop).toHaveBeenCalledOnce();
  });

  it("stops and forgets the jobs of a deleted account", async () => {
    const { jobs } = setup();
    const stop = vi.fn();
    const other = vi.fn();
    jobs.start({ ...base, ownerId: "alice", stop });
    jobs.start({ ...base, ownerId: "bob", stop: other });
    jobs.dropOwner("alice");
    await Promise.resolve();
    expect(stop).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();
    expect(await jobs.list("alice")).toEqual([]);
    expect(await jobs.list("bob")).toHaveLength(1);
  });

  it("starts a retry once when it is asked for twice", async () => {
    const { jobs } = setup();
    let begin = (_started: boolean) => {};
    const retry = vi.fn(
      () => new Promise<boolean>((resolve) => (begin = resolve)),
    );
    const handle = jobs.start({ ...base, ownerId: "alice", retry });
    handle.fail(null, { canRetry: true });
    const first = jobs.retry("alice", handle.id);
    expect(await jobs.retry("alice", handle.id)).toBe(false);
    begin(true);
    expect(await first).toBe(true);
    expect(retry).toHaveBeenCalledOnce();
  });

  it("sends progress at most 4 times a second, only to the owner", async () => {
    const { jobs, sent } = setup();
    const handle = jobs.start({ ...base, ownerId: "alice" });
    for (let i = 0; i < 100; i++) handle.update({ percent: i });
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent.length).toBeLessThanOrEqual(4);
    expect(sent.every((item) => item.userId === "alice")).toBe(true);
    const last = sent.at(-1)?.data as Array<{ percent: number }>;
    expect(last[0].percent).toBe(99);
  });

  it("says the percent of steps done when a job gives none", async () => {
    const { jobs } = setup();
    const handle = jobs.start({ ...base, ownerId: "alice" });
    const percent = async () => (await jobs.list("alice"))[0].percent;
    const steps = (done: number, total: number) => ({
      progress: { done, total, unit: "items" as const },
    });
    handle.update(steps(578, 3066));
    expect(await percent()).toBe(19);
    handle.update({ ...steps(1, 4), percent: 80 });
    expect(await percent()).toBe(80);
    handle.update(steps(0, 0));
    expect(await percent()).toBe(80);
  });

  it("writes history only at start and end", async () => {
    const { jobs, history } = setup();
    const handle = jobs.start({ ...base, ownerId: "alice", persist: true });
    for (let i = 0; i < 50; i++) handle.update({ percent: i });
    handle.done();
    await vi.waitFor(() => expect(history.end).toHaveBeenCalledOnce());
    expect(history.start).toHaveBeenCalledOnce();
    expect(history.end).toHaveBeenCalledWith(
      handle.id,
      "done",
      expect.any(String),
    );
  });

  it("writes the start of a short job before its end", async () => {
    const { jobs, history } = setup();
    const order: string[] = [];
    history.start.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push("start");
    });
    history.end.mockImplementation(async () => {
      order.push("end");
    });
    jobs.start({ ...base, ownerId: "alice", persist: true }).done();
    await vi.waitFor(() => expect(order).toEqual(["start", "end"]));
  });

  it("keeps a failed job until its owner has seen it", async () => {
    const { jobs } = setup();
    const handle = jobs.start({ ...base, ownerId: "alice" });
    handle.fail({ key: "jobs.detail.copyFailed" });
    let [job] = await jobs.list("alice");
    expect(job.state).toBe("failed");
    expect(job.seen).toBe(false);
    expect(jobs.seen("alice", handle.id)).toBe(true);
    [job] = await jobs.list("alice");
    expect(job.seen).toBe(true);
  });

  it("keeps only the last 20 finished jobs", async () => {
    const { jobs } = setup();
    for (let i = 0; i < 25; i++) {
      jobs.start({ ...base, ownerId: "alice" }).done();
      await vi.advanceTimersByTimeAsync(5);
    }
    jobs.start({ ...base, ownerId: "alice" });
    const list = await jobs.list("alice");
    expect(list.filter((job) => job.state === "done")).toHaveLength(20);
    expect(list.filter((job) => job.state === "running")).toHaveLength(1);
  });

  it("hides details and stops the job when host access is lost", async () => {
    let allowed = true;
    const { jobs } = setup(() => allowed);
    const stop = vi.fn();
    jobs.start({
      ...base,
      ownerId: "alice",
      hostIds: [7],
      link: { tabType: "files", hostId: 7 },
      stop,
    });
    expect((await jobs.list("alice"))[0].title.key).toBe("jobs.title.copying");
    allowed = false;
    await vi.advanceTimersByTimeAsync(11_000);
    const [job] = await jobs.list("alice");
    expect(job.title.key).toBe("jobs.title.hidden");
    expect(job.link).toBeNull();
    expect(job.hostIds).toEqual([]);
    expect(stop).toHaveBeenCalled();
  });

  it("hides the job but lets it run while access can't be checked", async () => {
    let database = true;
    const { jobs } = setup(() => {
      if (!database) throw new Error("connection refused");
      return true;
    });
    const stop = vi.fn();
    jobs.start({ ...base, ownerId: "alice", hostIds: [7], stop });
    await jobs.list("alice");
    database = false;
    await vi.advanceTimersByTimeAsync(11_000);
    expect((await jobs.list("alice"))[0].title.key).toBe("jobs.title.hidden");
    expect(stop).not.toHaveBeenCalled();
    database = true;
    expect((await jobs.list("alice"))[0].title.key).toBe("jobs.title.copying");
  });

  it("retries a failed job when the feature allows it", async () => {
    const retry = vi.fn(() => true);
    const { jobs, history } = setup();
    const handle = jobs.start({
      ...base,
      ownerId: "alice",
      retry,
      persist: true,
    });
    handle.fail(null, { canRetry: true });
    expect((await jobs.get("alice", handle.id))?.can.retry).toBe(true);
    expect(await jobs.retry("alice", handle.id)).toBe(true);
    expect((await jobs.get("alice", handle.id))?.state).toBe("running");
    await vi.waitFor(() =>
      expect(history.reopen).toHaveBeenCalledWith(handle.id),
    );
  });

  it("cleans up after a stop only when offered", async () => {
    const cleanup = vi.fn(async () => true);
    const { jobs } = setup();
    const handle = jobs.start({ ...base, ownerId: "alice", cleanup });
    expect(await jobs.cleanup("alice", handle.id)).toBe(false);
    handle.stopped({ key: "jobs.detail.partialLeft" }, { canCleanup: true });
    expect(await jobs.cleanup("alice", handle.id)).toBe(true);
    const job = await jobs.get("alice", handle.id);
    expect(job?.detail?.key).toBe("jobs.detail.cleaned");
    expect(job?.can.cleanup).toBe(false);
  });

  it("shows jobs a restart cut off as stopped", async () => {
    const { jobs } = setup();
    jobs.restore([
      {
        id: "run-1",
        ownerId: "alice",
        kind: "file-copy",
        title: base.title,
        hostIds: [],
        startedAt: "2026-12-13T10:00:00.000Z",
        endedAt: "2026-12-13T10:05:00.000Z",
      },
    ]);
    const [job] = await jobs.list("alice");
    expect(job.state).toBe("stopped");
    expect(job.detail?.key).toBe("jobs.detail.restarted");
    expect(job.seen).toBe(false);
    expect(await jobs.list("bob")).toEqual([]);
  });
});

it("lets only the owner pause and resume a running transfer", async () => {
  const { jobs } = setup();
  const setPaused = vi.fn(() => true);
  const job = jobs.start({ ...base, ownerId: "alice", setPaused });
  job.update({ canPause: true });
  expect(await jobs.setPaused("bob", job.id, true)).toBeNull();
  expect(await jobs.setPaused("alice", job.id, true)).toBe(true);
  expect(await jobs.setPaused("alice", job.id, true)).toBe(false);
  expect(await jobs.setPaused("bob", job.id, false)).toBeNull();
  expect(await jobs.setPaused("alice", job.id, false)).toBe(true);
  job.done();
  expect(await jobs.setPaused("alice", job.id, true)).toBe(false);
  expect(setPaused.mock.calls).toEqual([[true], [false]]);
});

it("sets a speed only for the owner and only while the job has one", async () => {
  const { jobs } = setup();
  const setSpeedLimit = vi.fn();
  const job = jobs.start({ ...base, ownerId: "alice", setSpeedLimit });
  const shown = async () => (await jobs.get("alice", job.id))!.speedLimit;
  expect(await shown()).toBeUndefined();
  expect(await jobs.setSpeedLimit("alice", job.id, 5)).toBe(false);
  job.update({ canLimitSpeed: true });
  expect(await shown()).toBeNull();
  expect(await jobs.setSpeedLimit("bob", job.id, 5)).toBeNull();
  expect(await jobs.setSpeedLimit("alice", job.id, 5)).toBe(true);
  expect(await shown()).toBe(5);
  job.update({ canLimitSpeed: false });
  expect(await shown()).toBeUndefined();
  job.update({ canLimitSpeed: true });
  expect(await shown()).toBe(5);
  job.done();
  expect(await shown()).toBeUndefined();
  expect(await jobs.setSpeedLimit("alice", job.id, 0)).toBe(false);
  expect(setSpeedLimit.mock.calls).toEqual([[5]]);

  const plain = jobs.start({ ...base, ownerId: "alice" });
  plain.update({ canLimitSpeed: true });
  expect(await jobs.setSpeedLimit("alice", plain.id, 5)).toBe(false);
});
