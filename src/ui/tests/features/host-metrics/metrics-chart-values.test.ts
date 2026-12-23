import { describe, expect, it } from "vitest";
import { metricValues } from "@/features/host-metrics/MetricsChartWidget";

const row = (ts: string, rx: number, cpu = 5) => ({
  ts,
  cpu_percent: cpu,
  mem_percent: null,
  disk_percent: null,
  net_rx_bytes: rx,
  net_tx_bytes: null,
});

describe("metricValues", () => {
  it("draws network counters as a rate", () => {
    const rows = [
      row("2026-12-01 10:00:00", 5_000_000_000),
      row("2026-12-01 10:01:00", 5_120_000_000),
      // the host restarted and the counter started over
      row("2026-12-01 10:02:00", 1000),
    ];
    expect(metricValues(rows, "net_rx")).toEqual([2]);
    expect(metricValues(rows, "cpu")).toEqual([5, 5, 5]);
    expect(metricValues(rows, "net_tx")).toEqual([]);
  });
});
