import type { ServerMetrics } from "@/types/host-metrics/metrics";
import {
  DiskSummary,
  CpuSummary,
  SwapSummary,
  NetworkSummary,
  MemorySummary,
} from "@/features/host-metrics/cards/LiveSummary";
import type { ReactNode } from "react";
import type { MetricCardHistories } from ".";

/** The Overview form of a Host Metrics card, or null for cards with none. */
export function renderLiveSummary(
  cardId: string,
  metrics: ServerMetrics | null,
  histories: MetricCardHistories,
): ReactNode {
  switch (cardId) {
    case "cpu":
      return <CpuSummary metrics={metrics} points={histories.cpu} />;
    case "memory":
      return <MemorySummary metrics={metrics} points={histories.memory} />;
    case "swap":
      return <SwapSummary metrics={metrics} points={histories.swap ?? []} />;
    case "disk":
      return <DiskSummary metrics={metrics} points={histories.disk} />;
    case "network":
      return <NetworkSummary metrics={metrics} />;
    default:
      return null;
  }
}
