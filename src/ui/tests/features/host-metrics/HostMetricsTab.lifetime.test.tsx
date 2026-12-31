import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ServerMetrics } from "../../../../types/host-metrics/metrics.js";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

const api = vi.hoisted(() => ({
  getMetrics: vi.fn(),
  startMetrics: vi.fn(),
  stopMetrics: vi.fn(async () => undefined),
  heartbeat: vi.fn(async () => true),
  registerViewer: vi.fn(async () => ({ viewerSessionId: "viewer-2" })),
  submitTotp: vi.fn(),
  managerGet: vi.fn(() => new Promise(() => {})),
}));
vi.mock("@/features/host-metrics/host-metrics-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHostMetricsApi: () => api,
}));
vi.mock("@/features/host-metrics/hooks/useHostMetricsPreferences", () => ({
  useHostMetricsPreferences: () => ({
    layout: { slots: [], columns: 3 },
    setLayout: vi.fn(),
    loaded: true,
  }),
}));

import { HostMetricsTab } from "@/features/host-metrics/HostMetricsTab";

const HOST = {
  id: 1,
  name: "box",
  ip: "10.0.0.5",
  username: "admin",
  pluginSettings: {
    "host-metrics": { metricsEnabled: true, metricsInterval: 30 },
  },
};
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  api.getMetrics.mockResolvedValue({
    cpu: { percent: 5 },
    lastChecked: "a",
  } as unknown as ServerMetrics);
  api.startMetrics.mockResolvedValue({ viewerSessionId: "viewer-1" });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("HostMetricsTab from open to close", () => {
  it("asks for nothing more when it closed while connecting", async () => {
    let started: (value: { viewerSessionId: string }) => void = () => {};
    api.startMetrics.mockReturnValueOnce(
      new Promise((resolve) => (started = resolve)),
    );
    const view = render(<HostMetricsTab hostConfig={HOST} />);
    await pass(600);
    expect(api.startMetrics).toHaveBeenCalledTimes(1);
    view.unmount();
    started({ viewerSessionId: "late" });
    await pass(120_000);
    expect(api.getMetrics).not.toHaveBeenCalled();
    expect(api.stopMetrics).toHaveBeenLastCalledWith(1, "late");
  });

  it("registers again when the server dropped it", async () => {
    render(<HostMetricsTab hostConfig={HOST} />);
    await pass(600);
    api.heartbeat.mockResolvedValueOnce(false);
    await pass(30_000);
    expect(api.registerViewer).toHaveBeenCalledWith(1, expect.any(Array));
    await pass(30_000);
    expect(api.heartbeat).toHaveBeenLastCalledWith(
      "viewer-2",
      expect.any(Array),
    );
  });

  it("closes when the passphrase question is cancelled", async () => {
    api.startMetrics.mockResolvedValue({ status: "passphrase_required" });
    const onClose = vi.fn();
    render(<HostMetricsTab hostConfig={HOST} onClose={onClose} />);
    await pass(600);
    act(() => screen.getByRole("button", { name: /cancel/i }).click());
    expect(onClose).toHaveBeenCalled();
  });
});
