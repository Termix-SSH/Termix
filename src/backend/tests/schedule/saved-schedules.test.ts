import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const warn = vi.hoisted(() => vi.fn());
vi.mock("../../logging/logger.js", () => ({ systemLogger: { warn } }));
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentSavedScheduleRepository: () => {
    throw new Error("not in this test");
  },
}));

const { fakeSavedSchedules } = await import("../fixtures/saved-schedules.js");
const { daily, TimingError } = await import("../../schedule/timing.js");

const START = new Date("2027-01-01T00:00:00Z");
const MINUTE = 60_000;
const NOW = { jitterMs: 0 };

/** Fake timers count from START, so each test says when it is. */
beforeEach(() => {
  vi.useFakeTimers({ now: START });
  warn.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("saved schedules", () => {
  it("runs an item at its time in the user's zone, again the next day", async () => {
    const { savedSchedules, rows } = fakeSavedSchedules();
    const run = vi.fn();
    const { schedule } = savedSchedules.register("t", {
      ...NOW,
      missed: "skip",
      run,
    });
    const zone = "America/Chicago";
    expect(await schedule.set("7", daily({ hour: 19, zone }))).toBe(
      "2027-01-01T01:00:00.000Z",
    );
    await vi.advanceTimersByTimeAsync(59 * MINUTE);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0][0]).toMatchObject({
      item: "7",
      dueAt: new Date("2027-01-01T01:00:00Z"),
    });
    expect(rows[0].nextRunAt).toBe("2027-01-02T01:00:00.000Z");
    expect((await schedule.get("7"))?.lastRunAt).toMatch(/^2027-01-01T01:00/);
  });

  it("waits a random time so runs do not start together", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const { savedSchedules } = fakeSavedSchedules();
    const run = vi.fn();
    const { schedule } = savedSchedules.register("t", {
      jitterMs: 60_000,
      missed: "skip",
      run,
    });
    await schedule.set("1", { every: 1 });
    await vi.advanceTimersByTimeAsync(MINUTE + 29_000);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(run).toHaveBeenCalledOnce();
    vi.restoreAllMocks();
  });

  it("picks up after a restart, and runs or skips what was missed", async () => {
    const rows = fakeSavedSchedules().rows;
    for (const missed of ["run", "skip"] as const) {
      const first = fakeSavedSchedules(rows).savedSchedules.register(missed, {
        missed,
        run: vi.fn(),
      });
      await first.schedule.set("1", { every: 60 });
      await first.stop();
    }
    vi.setSystemTime(START.getTime() + 150 * MINUTE);
    const { savedSchedules } = fakeSavedSchedules(rows);
    const run = vi.fn();
    const skip = vi.fn();
    const again = savedSchedules.register("run", {
      ...NOW,
      missed: "run",
      run,
    });
    savedSchedules.register("skip", { ...NOW, missed: "skip", run: skip });
    // Set again at every start, which must not move the next run.
    await again.schedule.set("1", { every: 60 });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(run).toHaveBeenCalledOnce();
    expect(skip).not.toHaveBeenCalled();
    for (const row of rows)
      expect(row.nextRunAt).toBe("2027-01-01T03:00:00.000Z");
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(run).toHaveBeenCalledTimes(2);
    expect(skip).toHaveBeenCalledOnce();
  });

  it("runs a single time once and forgets it, and a run may set the next", async () => {
    const { savedSchedules, rows } = fakeSavedSchedules();
    const seen: string[] = [];
    const { schedule } = savedSchedules.register("t", {
      ...NOW,
      missed: "run",
      run: async ({ item }) => {
        seen.push(item);
        if (seen.length === 1) {
          await schedule.set(item, {
            at: new Date(Date.now() + 5 * MINUTE).toISOString(),
          });
        }
      },
    });
    await schedule.set("1", { at: START.toISOString() });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(seen).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(seen).toHaveLength(2);
    expect(rows).toEqual([]);
  });

  it("never runs an item twice at once", async () => {
    const { savedSchedules } = fakeSavedSchedules();
    let running = 0;
    let peak = 0;
    const { schedule } = savedSchedules.register("t", {
      ...NOW,
      missed: "skip",
      run: async () => {
        peak = Math.max(peak, ++running);
        await new Promise((resolve) => setTimeout(resolve, 3 * MINUTE));
        running--;
      },
    });
    await schedule.set("1", { every: 1 });
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(peak).toBe(1);
  });

  it("does not run an item that was changed or removed in its random wait", async () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const { savedSchedules } = fakeSavedSchedules();
    const run = vi.fn();
    const { schedule } = savedSchedules.register("t", {
      jitterMs: 30_000,
      missed: "run",
      run,
    });
    await schedule.set("removed", { every: 1 });
    await schedule.set("changed", { every: 1 });
    await vi.advanceTimersByTimeAsync(MINUTE + 1000);
    await schedule.remove("removed");
    await schedule.set("changed", { every: 60 });
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(run).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("logs a run that fails and keeps the schedule", async () => {
    const { savedSchedules } = fakeSavedSchedules();
    const run = vi.fn(async () => {
      throw new Error("no route");
    });
    const { schedule } = savedSchedules.register("t", {
      ...NOW,
      missed: "skip",
      run,
    });
    await schedule.set("1", { every: 1 });
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    expect(run.mock.calls.length).toBeGreaterThan(1);
    expect(warn).toHaveBeenCalledWith(
      "A scheduled run failed",
      expect.objectContaining({ kind: "t", error: "no route" }),
    );
  });

  it("tells a run to stop, waits for it, and leaves no timer", async () => {
    const { savedSchedules, rows } = fakeSavedSchedules();
    let ended = false;
    const { schedule, stop } = savedSchedules.register("t", {
      ...NOW,
      missed: "skip",
      run: ({ signal }) =>
        new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => {
            ended = true;
            resolve();
          }),
        ),
    });
    await schedule.set("1", { every: 1 });
    await vi.advanceTimersByTimeAsync(MINUTE + 20_000);
    await stop();
    expect(ended).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(rows).toHaveLength(1);
    // The name is free again, as when a feature starts a second time.
    expect(() =>
      savedSchedules.register("t", { missed: "skip", run: vi.fn() }),
    ).not.toThrow();
  });

  it("gives up waiting for a run that ignores the stop", async () => {
    const { savedSchedules } = fakeSavedSchedules();
    const { schedule, stop } = savedSchedules.register("t", {
      ...NOW,
      missed: "skip",
      run: () => new Promise(() => {}),
    });
    await schedule.set("1", { every: 1 });
    await vi.advanceTimersByTimeAsync(MINUTE + 20_000);
    const stopped = vi.fn();
    void stop().then(stopped);
    await vi.advanceTimersByTimeAsync(3000);
    expect(stopped).toHaveBeenCalled();
  });

  it("refuses a schedule that can't run and keeps the old one", async () => {
    const { savedSchedules, rows } = fakeSavedSchedules();
    const { schedule } = savedSchedules.register("t", {
      missed: "skip",
      run: vi.fn(),
    });
    await schedule.set("1", { every: 5 });
    await expect(
      schedule.set("1", { cron: "0 0 30 2 *", zone: "UTC" }),
    ).rejects.toThrow(TimingError);
    expect(rows[0].timing).toBe('{"every":5}');
  });
});
