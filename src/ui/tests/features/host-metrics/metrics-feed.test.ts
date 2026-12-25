import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostMetricsApi } from "@/features/host-metrics/host-metrics-api";
import { useMetricsFeed } from "@/features/host-metrics/metrics-feed";

function fakeApi() {
  return {
    startMetrics: vi.fn(async () => ({ viewerSessionId: "v1" })),
    stopMetrics: vi.fn(async () => undefined),
    registerViewer: vi.fn(async () => ({ viewerSessionId: "v2" })),
    heartbeat: vi.fn(async () => true),
    getMetrics: vi.fn(async () => ({ cpu: { percent: 5 }, lastChecked: "a" })),
  };
}
const useCards = (api: HostMetricsApi, hostId: number, cards: string[]) => {
  // One tile per card, the way the host page draws them.
  useMetricsFeed(api, hostId, cards.length > 0, 30_000, null, cards[0] ?? "");
  useMetricsFeed(api, hostId, cards.length > 1, 30_000, null, cards[1] ?? "");
};
const settle = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useMetricsFeed", () => {
  it("asks the host once, for the cards of every tile", async () => {
    const api = fakeApi();
    renderHook(() =>
      useCards(api as unknown as HostMetricsApi, 1, ["cpu", "ports"]),
    );
    await settle();
    expect(api.startMetrics).toHaveBeenCalledExactlyOnceWith(1, {
      needs: ["cpu", "ports"],
    });
  });

  it("asks right away for a tile that is added later", async () => {
    const api = fakeApi();
    const view = renderHook(
      ({ cards }) => useCards(api as unknown as HostMetricsApi, 2, cards),
      { initialProps: { cards: ["cpu"] } },
    );
    await settle();
    api.getMetrics.mockClear();
    view.rerender({ cards: ["cpu", "firewall"] });
    await settle(10);
    expect(api.heartbeat).toHaveBeenCalledWith("v1", ["cpu", "firewall"]);
    await settle(3000);
    expect(api.getMetrics).toHaveBeenCalledTimes(1);

    // A removed tile is not asked for again.
    view.rerender({ cards: ["cpu"] });
    await settle(30_000);
    expect(api.heartbeat).toHaveBeenLastCalledWith("v1", ["cpu"]);
  });

  it("lets go of a viewer the server made after the last tile left", async () => {
    const api = fakeApi();
    let started: (value: { viewerSessionId: string }) => void = () => {};
    api.startMetrics.mockReturnValueOnce(
      new Promise((resolve) => (started = resolve)),
    );
    const view = renderHook(() =>
      useCards(api as unknown as HostMetricsApi, 4, ["cpu"]),
    );
    await settle();
    view.unmount();
    started({ viewerSessionId: "late" });
    await settle();
    expect(api.stopMetrics).toHaveBeenLastCalledWith(4, "late");
    expect(api.getMetrics).not.toHaveBeenCalled();
  });

  it("registers again when the server dropped the viewer", async () => {
    const api = fakeApi();
    const view = renderHook(() =>
      useCards(api as unknown as HostMetricsApi, 3, ["cpu"]),
    );
    await settle();
    api.heartbeat.mockResolvedValueOnce(false);
    await settle(30_000);
    expect(api.registerViewer).toHaveBeenCalledWith(3, ["cpu"]);
    view.unmount();
    expect(api.stopMetrics).toHaveBeenCalledWith(3, "v2");
  });

  it("asks nothing while the page is hidden, and at once when it is back", async () => {
    const api = fakeApi();
    renderHook(() => useCards(api as unknown as HostMetricsApi, 5, ["cpu"]));
    await settle();
    const page = vi.spyOn(document, "visibilityState", "get");
    const show = (state: "hidden" | "visible") => {
      page.mockReturnValue(state);
      document.dispatchEvent(new Event("visibilitychange"));
    };
    show("hidden");
    api.getMetrics.mockClear();
    api.heartbeat.mockClear();
    await settle(120_000);
    expect(api.getMetrics).not.toHaveBeenCalled();
    expect(api.heartbeat).not.toHaveBeenCalled();
    show("visible");
    await settle();
    expect(api.getMetrics).toHaveBeenCalledTimes(1);
    expect(api.heartbeat).toHaveBeenCalledTimes(1);
    page.mockRestore();
  });
});
