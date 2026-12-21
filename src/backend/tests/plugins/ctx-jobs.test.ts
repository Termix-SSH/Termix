import { describe, expect, it, vi } from "vitest";
import { runAsActor } from "../../plugins/actor.js";
import { DisposableBag } from "../../plugins/disposables.js";
import { createPluginJobs } from "../../plugins/ctx-jobs.js";

const handles = vi.hoisted(() => ({
  done: vi.fn(),
  fail: vi.fn(),
  stopped: vi.fn(),
  update: vi.fn(),
}));
const start = vi.hoisted(() =>
  vi.fn((_: { stop?: () => Promise<void> }) => ({
    ...handles,
    id: crypto.randomUUID(),
  })),
);
vi.mock("../../jobs/jobs.js", () => ({ jobs: { start } }));

function setup() {
  const bag = new DisposableBag("sample");
  return { jobs: createPluginJobs("sample", bag), bag };
}

describe("plugin jobs", () => {
  it("keeps jobs with the plugin and user who started them", async () => {
    const { jobs } = setup();
    await expect(jobs.start("Copy")).rejects.toThrow();
    await runAsActor("alice", "request", async () => {
      const id = await jobs.start("Copy");
      expect(start).toHaveBeenLastCalledWith(
        expect.objectContaining({ ownerId: "alice", featureId: "sample" }),
      );
      await expect(setup().jobs.finish(id)).rejects.toThrow();
      await expect(
        runAsActor("bob", "request", () => jobs.finish(id)),
      ).rejects.toThrow();
      await expect(jobs.update(id, NaN)).rejects.toThrow();
      await jobs.update(id, 40);
      expect(handles.update).toHaveBeenCalledWith({ percent: 40 });
      await jobs.finish(id);
      await expect(jobs.fail(id)).rejects.toThrow();
    });
  });

  it("stops once and clears unfinished jobs on exit", async () => {
    const { jobs, bag } = setup();
    const stop = vi.fn();
    await runAsActor("alice", "request", async () => {
      await jobs.start("Copy", stop);
      const cancel = start.mock.lastCall?.[0].stop;
      await Promise.all([cancel?.(), cancel?.()]);
      expect(stop).toHaveBeenCalledTimes(1);
      const id = await jobs.start("Transfer");
      await bag.disposeAll();
      expect(handles.fail).toHaveBeenCalled();
      await expect(jobs.finish(id)).rejects.toThrow();
      await expect(jobs.start("Copy")).rejects.toThrow();
    });
  });

  it("limits active jobs and repeated starts", async () => {
    const { jobs } = setup();
    await runAsActor("alice", "request", async () => {
      const ids = await Promise.all(
        Array.from({ length: 16 }, () => jobs.start("Copy")),
      );
      await expect(jobs.start("Copy")).rejects.toThrow("limit");
      for (const id of ids) await jobs.finish(id);
      for (let i = 16; i < 60; i++) await jobs.fail(await jobs.start("Copy"));
      await expect(jobs.start("Copy")).rejects.toThrow("limit");
    });
  });
});
