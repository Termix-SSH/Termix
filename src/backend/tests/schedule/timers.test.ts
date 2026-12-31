import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const warn = vi.hoisted(() => vi.fn());
vi.mock("../../logging/logger.js", () => ({ systemLogger: { warn } }));

const { coreTimers, stopCoreTimers } = await import("../../schedule/timers.js");

beforeEach(() => {
  vi.useFakeTimers();
  warn.mockClear();
});
afterEach(() => {
  stopCoreTimers();
  vi.useRealTimers();
});

describe("core timers", () => {
  it("waits for the first run, then repeats from there", async () => {
    const job = vi.fn();
    coreTimers.every(1000, job, { firstAfterMs: 300 });
    await vi.advanceTimersByTimeAsync(299);
    expect(job).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(job).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(job).toHaveBeenCalledTimes(2);
  });

  it("logs a failure under its id and goes on", async () => {
    const job = vi.fn(async () => {
      throw new Error("no network");
    });
    coreTimers.every(1000, job, { id: "trust_check" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(job).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith("Scheduled trust check failed", {
      operation: "trust_check",
      error: "no network",
    });
  });

  it("stops every timer at shutdown", async () => {
    const job = vi.fn();
    coreTimers.every(1000, job);
    coreTimers.every(1000, job, { firstAfterMs: 10 });
    coreTimers.after(50, job);
    stopCoreTimers();
    await vi.advanceTimersByTimeAsync(5000);
    expect(job).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
