import type { ServerMetrics } from "@/types/host-metrics/metrics";

const isLoopback = (name: string, type?: string | null) =>
  type === "loopback" || /^lo\d*$|^Loopback/i.test(name);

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
