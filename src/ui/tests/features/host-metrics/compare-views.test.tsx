import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
  useSettings: () => ({ values: {} }),
  useHosts: () => ({
    hosts: [
      { id: 1, name: "alpha", ip: "10.0.0.1", enableSsh: true },
      { id: 2, name: "beta", ip: "10.0.0.2", enableSsh: true },
    ],
    loaded: true,
  }),
}));
const saveFile = vi.hoisted(() => vi.fn());
vi.mock("@/lib/save-file", () => ({ saveFile }));

import { CompareView } from "@/features/host-metrics/compare/CompareView";
import { assignSlots } from "@/features/host-metrics/compare/assign-slots";
import { ExportView } from "@/features/host-metrics/compare/ExportView";
import type { HostMetricsApi } from "@/features/host-metrics/host-metrics-api";
import { buildLinePath } from "@/components/charts/line-geometry";
import { placeEndLabels } from "@/components/charts/line-geometry";
import { spreadLabels } from "@/components/charts/line-geometry";

afterEach(cleanup);

describe("colors", () => {
  it("stay with their host when another one goes", () => {
    const first = assignSlots([1, 2, 3], new Map());
    const next = assignSlots([1, 3, 4], first);
    expect([...next]).toEqual([
      [1, 0],
      [3, 2],
      [4, 1],
    ]);
  });
});

describe("end labels", () => {
  it("keeps them apart and inside the chart", () => {
    expect(spreadLabels([50, 52, 51], 14, 100)).toEqual([50, 78, 64]);
    expect(spreadLabels([99, 100], 14, 100)).toEqual([86, 100]);
    // Lines that end far apart keep their own height.
    const ends = [
      { x: 10, y: 50 },
      { x: 400, y: 50 },
      { x: 405, y: 52 },
    ];
    expect(placeEndLabels(ends, 100, 200)).toEqual([50, 50, 64]);
    expect(buildLinePath([1, null, 3], 10, 10, [0, 10])).toContain("h0");
  });
});

describe("CompareView", () => {
  it("asks for the picked hosts and lists a line for each", async () => {
    const compareHosts = vi.fn(async () => ({
      ts: ["2026-12-01T10:00:00.000Z", "2026-12-01T11:00:00.000Z"],
      series: [{ hostId: 1, values: [10, 20] }],
    }));
    render(
      <CompareView
        api={{ compareHosts } as unknown as HostMetricsApi}
        initialHosts={[1]}
        onClose={() => {}}
      />,
    );
    expect(await screen.findByRole("list", { name: /legend/ })).toBeTruthy();
    expect(compareHosts).toHaveBeenCalledWith([1], "cpu", "24h");
    fireEvent.click(screen.getByText("beta"));
    await vi.waitFor(() =>
      expect(compareHosts).toHaveBeenCalledWith([1, 2], "cpu", "24h"),
    );
  });
});

describe("ExportView", () => {
  it("downloads the picked range and metrics", async () => {
    const exportHistoryCsv = vi.fn(async () => new Blob(["x"]));
    render(
      <ExportView
        api={{ exportHistoryCsv } as unknown as HostMetricsApi}
        hostId={5}
        onClose={() => {}}
      />,
    );
    fireEvent.click(screen.getByText("hostMetrics.swapUsage"));
    fireEvent.click(screen.getByText("hostMetrics.exportCsv.download"));
    await vi.waitFor(() => expect(saveFile).toHaveBeenCalled());
    expect(exportHistoryCsv).toHaveBeenCalledWith(5, {
      days: 1,
      metrics: ["cpu", "memory", "disk", "net_rx", "net_tx"],
      zone: expect.any(String),
    });
  });
});
