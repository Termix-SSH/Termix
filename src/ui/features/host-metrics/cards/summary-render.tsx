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

/** Total receive and send rate over the host's interfaces, loopback left out. */
export function networkRates(metrics: ServerMetrics | null) {
  const list = (metrics?.network?.interfaces ?? []).filter(
    (item) => !isLoopback(item.name, item.details?.type),
  );
  let rx: number | null = null;
  let tx: number | null = null;
  for (const item of list) {
    if (item.rxRateBps != null) rx = (rx ?? 0) + item.rxRateBps;
    if (item.txRateBps != null) tx = (tx ?? 0) + item.txRateBps;
  }
  const up = list.filter((item) => item.state.toUpperCase() === "UP").length;
  return { rx, tx, up };
}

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

export const isLoopback = (name: string, type?: string | null) =>
  type === "loopback" || /^lo\d*$|^Loopback/i.test(name);
