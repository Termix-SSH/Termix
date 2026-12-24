import type { HistoryMetric } from "../../../../types/host-metrics/series.js";

/** Translation keys for the metrics that can be compared and exported. */
export const METRIC_LABELS: Record<HistoryMetric, string> = {
  cpu: "hostMetrics.cpuUsage",
  memory: "hostMetrics.memoryUsage",
  swap: "hostMetrics.swapUsage",
  disk: "hostMetrics.diskUsage",
  net_rx: "hostMetrics.compare.netRx",
  net_tx: "hostMetrics.compare.netTx",
};
