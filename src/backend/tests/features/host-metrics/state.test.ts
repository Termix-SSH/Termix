import { describe, expect, it, vi } from "vitest";
import {
  AuthFailureTracker,
  canStartInitialMetrics,
  createMetricsState,
  HostPollCache,
  metricsConcurrencyFor,
} from "../../../features/host-metrics/state.js";

const authFailureTracker = new AuthFailureTracker();

describe("auth failure tracking", () => {
  it("permanently pauses polling after a host key mismatch", () => {
    const hostId = 991266;
    authFailureTracker.recordFailure(hostId, "HOST_KEY", true);

    expect(authFailureTracker.shouldSkip(hostId)).toBe(true);
    expect(authFailureTracker.getSkipReason(hostId)).toContain(
      "host key changed",
    );

    authFailureTracker.reset(hostId);
  });
});

describe("initial metrics admission", () => {
  it("needs a viewer and a host core does not see as offline", () => {
    expect(canStartInitialMetrics("online", true)).toBe(true);
    expect(canStartInitialMetrics("offline", true)).toBe(false);
    expect(canStartInitialMetrics("online", false)).toBe(false);
    // Status checks off: core has no status, so the sample is tried.
    expect(canStartInitialMetrics(null, true)).toBe(true);
  });
});

describe("createMetricsState", () => {
  it("drops hardware and rate samples when the host uptime goes backwards", () => {
    const { rateSamples } = createMetricsState();
    rateSamples.observeUptime(7, 900);
    const previous = { at: 1, uptime: 900, cpu: {}, disks: {} };
    rateSamples.performance.set(7, previous);
    rateSamples.observeUptime(7, 905);
    expect(rateSamples.performance.has(7)).toBe(true);
    rateSamples.observeUptime(7, 5);
    expect(rateSamples.performance.has(7)).toBe(false);
  });

  it("gives every activation its own trackers", () => {
    const first = createMetricsState();
    const second = createMetricsState();
    first.authFailures.recordFailure(1, "AUTH", true);
    expect(first.authFailures.shouldSkip(1)).toBe(true);
    expect(second.authFailures.shouldSkip(1)).toBe(false);
  });
});

describe("metricsConcurrencyFor", () => {
  it("keeps a floor for small installs", () => {
    expect(metricsConcurrencyFor(0, {})).toBe(5);
    expect(metricsConcurrencyFor(1, {})).toBe(5);
    expect(metricsConcurrencyFor(60, {})).toBe(5);
  });

  it("scales up with the fleet", () => {
    expect(metricsConcurrencyFor(200, {})).toBe(10);
    expect(metricsConcurrencyFor(500, {})).toBe(25);
  });

  it("caps so a huge fleet cannot exhaust the host", () => {
    expect(metricsConcurrencyFor(100000, {})).toBe(50);
  });

  it("lets an operator override the sizing", () => {
    expect(metricsConcurrencyFor(1000, { METRICS_POLL_CONCURRENCY: "8" })).toBe(
      8,
    );
  });

  it("still caps an oversized override", () => {
    expect(
      metricsConcurrencyFor(10, { METRICS_POLL_CONCURRENCY: "9999" }),
    ).toBe(50);
  });

  it("ignores a nonsense override", () => {
    expect(
      metricsConcurrencyFor(500, { METRICS_POLL_CONCURRENCY: "abc" }),
    ).toBe(25);
  });

  it("sweeps 500 hosts inside a 30s interval, which the old fixed 5 could not", () => {
    const POLL_MS = 400;
    const hosts = 500;
    const sweepAt = (c: number) => Math.ceil(hosts / c) * POLL_MS;

    expect(sweepAt(5)).toBeGreaterThan(30_000);
    expect(sweepAt(metricsConcurrencyFor(hosts, {}))).toBeLessThan(30_000);
  });
});

describe("HostPollCache", () => {
  it("returns cached host within TTL for the same user", () => {
    const cache = new HostPollCache<{ id: number; name: string }>(60_000);
    cache.set(1, "user-a", { id: 1, name: "alpha" });
    expect(cache.get(1, "user-a")).toEqual({ id: 1, name: "alpha" });
    expect(cache.get(1, "user-b")).toBeNull();
  });

  it("expires entries after TTL", () => {
    vi.useFakeTimers();
    const cache = new HostPollCache<{ id: number }>(1_000);
    cache.set(7, "u", { id: 7 });
    expect(cache.get(7, "u")).toEqual({ id: 7 });
    vi.advanceTimersByTime(1_001);
    expect(cache.get(7, "u")).toBeNull();
    vi.useRealTimers();
  });

  it("invalidate drops a host or the whole cache", () => {
    const cache = new HostPollCache<{ id: number }>(60_000);
    cache.set(1, "u", { id: 1 });
    cache.set(2, "u", { id: 2 });
    cache.invalidate(1);
    expect(cache.get(1, "u")).toBeNull();
    expect(cache.get(2, "u")).toEqual({ id: 2 });
    cache.invalidate();
    expect(cache.get(2, "u")).toBeNull();
  });
});
