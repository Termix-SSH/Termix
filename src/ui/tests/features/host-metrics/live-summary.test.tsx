import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ServerMetrics } from "../../../../types/host-metrics/metrics";
import type { MetricCardHistories } from "@/features/host-metrics/cards";

vi.mock("@/app-api", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));

import { renderLiveSummary } from "@/features/host-metrics/cards/summary-render";
import { networkRates } from "@/features/host-metrics/cards/summary-render";

const histories = {
  ts: [],
  cpu: [10, 20],
  memory: [40],
  swap: [],
  disk: [50],
  gpu: {},
} as unknown as MetricCardHistories;

const metrics = {
  cpu: { percent: 20.4, cores: 4, load: [0.5, 0.4, 0.3] },
  memory: { percent: 40, usedGiB: 3.2, totalGiB: 8 },
  swap: { percent: 0, usedBytes: 0, totalBytes: 0 },
  disk: { percent: 50, usedHuman: "49G", totalHuman: "99G", mount: "/" },
  network: {
    interfaces: [
      { name: "lo", state: "UNKNOWN", rxRateBps: 9999, txRateBps: 9999 },
      { name: "eth0", state: "UP", rxRateBps: 2048, txRateBps: 1024 },
      { name: "eth1", state: "down", rxRateBps: null, txRateBps: 1024 },
    ],
  },
} as unknown as ServerMetrics;

describe("live summaries", () => {
  it("adds up rates without loopback and counts interfaces that are up", () => {
    expect(networkRates(metrics)).toEqual({ rx: 2048, tx: 2048, up: 1 });
    expect(networkRates(null)).toEqual({ rx: null, tx: null, up: 0 });
  });

  it("shows the number big with its caption", () => {
    render(<>{renderLiveSummary("cpu", metrics, histories)}</>);
    expect(screen.getByText("20%")).toBeTruthy();
    expect(screen.getByText(/hostMetrics.cpuCores/)).toBeTruthy();
  });

  it("shows memory, disk, network and a host with no swap", () => {
    render(
      <>
        {renderLiveSummary("memory", metrics, histories)}
        {renderLiveSummary("disk", metrics, histories)}
        {renderLiveSummary("network", metrics, histories)}
        {renderLiveSummary("swap", metrics, histories)}
      </>,
    );
    expect(screen.getByText("40%")).toBeTruthy();
    expect(screen.getByText("50%")).toBeTruthy();
    expect(screen.getByText("2.0 KB/s")).toBeTruthy();
    expect(screen.getByText("hostMetrics.swapNone")).toBeTruthy();
  });

  it("shows a dash before the first reading and nothing for other cards", () => {
    render(<>{renderLiveSummary("disk", null, histories)}</>);
    expect(screen.getByText("-")).toBeTruthy();
    expect(renderLiveSummary("processes", metrics, histories)).toBeNull();
  });
});
