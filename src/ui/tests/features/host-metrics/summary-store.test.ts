import { afterEach, describe, expect, it, vi } from "vitest";
import { createMetricsSummaryStore } from "@/features/host-metrics/summary-store";
import type { HostMetricsApi } from "@/features/host-metrics/host-metrics-api";

afterEach(() => {
  vi.useRealTimers();
});

function fakeApi() {
  return {
    registerViewer: vi.fn(async () => ({
      success: true,
      viewerSessionId: "v1",
    })),
    unregisterViewer: vi.fn(async () => undefined),
    heartbeat: vi.fn(async () => true),
    getMetrics: vi.fn(async () => ({ cpu: { percent: 5 } })),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("metrics summary store", () => {
  it("gives only a few hosts a live slot and hands freed slots on", () => {
    const store = createMetricsSummaryStore(
      fakeApi() as unknown as HostMetricsApi,
    );
    const grants = Array.from({ length: 8 }, () => vi.fn());
    const releases = grants.map((grant) => store.claimLive(grant));
    expect(grants.filter((g) => g.mock.calls.length > 0)).toHaveLength(6);
    expect(grants[6]).not.toHaveBeenCalled();
    releases[0]();
    expect(grants[6]).toHaveBeenCalledTimes(1);
    releases[7]();
    releases[1]();
    expect(grants[7]).not.toHaveBeenCalled();
  });

  it("holds one viewer per host while anything watches it", async () => {
    const api = fakeApi();
    const store = createMetricsSummaryStore(api as unknown as HostMetricsApi);
    const listener = vi.fn();

    const first = store.watch(7, listener);
    const second = store.watch(7, vi.fn());
    await flush();

    expect(api.registerViewer).toHaveBeenCalledOnce();
    expect(store.get(7)).toEqual({ cpu: { percent: 5 } });
    expect(listener).toHaveBeenCalled();

    first();
    expect(api.unregisterViewer).not.toHaveBeenCalled();
    second();
    expect(store.get(7)).toBeNull();
    await flush();
    expect(api.unregisterViewer).toHaveBeenCalledWith(7, "v1");
  });

  it("lets go of many hosts one at a time", async () => {
    const api = fakeApi();
    const done: Array<() => void> = [];
    api.unregisterViewer.mockImplementation(
      () =>
        new Promise<undefined>((resolve) =>
          done.push(() => resolve(undefined)),
        ),
    );
    const store = createMetricsSummaryStore(api as unknown as HostMetricsApi);
    const stops = [1, 2, 3].map((hostId) => store.watch(hostId, vi.fn()));
    await flush();
    for (const stop of stops) stop();
    await flush();
    expect(api.unregisterViewer).toHaveBeenCalledTimes(1);
    done[0]();
    await flush();
    expect(api.unregisterViewer).toHaveBeenCalledTimes(2);
  });

  it("registers again when the server dropped the viewer", async () => {
    vi.useFakeTimers();
    const api = fakeApi();
    const store = createMetricsSummaryStore(api as unknown as HostMetricsApi);
    store.watch(7, vi.fn());
    await vi.advanceTimersByTimeAsync(0);

    api.heartbeat.mockResolvedValueOnce(false);
    // 30 seconds plus up to 10% jitter.
    await vi.advanceTimersByTimeAsync(33_000);
    expect(api.registerViewer).toHaveBeenCalledTimes(2);
    store.dispose();
  });

  it("asks for what any watcher shows, and at once for something new", async () => {
    const api = fakeApi();
    const store = createMetricsSummaryStore(api as unknown as HostMetricsApi);
    store.watch(7, vi.fn());
    await flush();
    expect(api.registerViewer).toHaveBeenCalledWith(7, []);
    const stop = store.watch(7, vi.fn(), ["updates"]);
    await flush();
    expect(api.heartbeat).toHaveBeenLastCalledWith("v1", ["updates"]);
    stop();
    store.dispose();
  });

  it("backs off while rows stay the same and keeps few requests open", async () => {
    vi.useFakeTimers();
    const api = fakeApi();
    let open = 0;
    let most = 0;
    api.getMetrics.mockImplementation(async () => {
      open++;
      most = Math.max(most, open);
      await new Promise((resolve) => setTimeout(resolve, 10));
      open--;
      return { cpu: { percent: 5 } };
    });
    const store = createMetricsSummaryStore(api as unknown as HostMetricsApi);
    for (let id = 1; id <= 20; id++) store.watch(id, vi.fn());
    await vi.advanceTimersByTimeAsync(1_000);
    expect(most).toBeLessThanOrEqual(3);
    api.getMetrics.mockClear();
    most = 0;

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(most).toBeLessThanOrEqual(3);
    // Every 30 seconds would be 20 rounds; stable rows slow toward 60.
    const rounds = api.getMetrics.mock.calls.length / 20;
    expect(rounds).toBeLessThan(18);
    expect(rounds).toBeGreaterThanOrEqual(9);
    store.dispose();
  });
});
