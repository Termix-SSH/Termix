import type { HostMetricsCardId } from "../../../types/host-metrics/host-metrics.js";

/** Cards offered as host page tiles, with no history to load first. */
export const HOST_PAGE_CARDS: HostMetricsCardId[] = [
  "cpu",
  "memory",
  "swap",
  "disk",
  "network",
  "uptime",
  "system",
  "processes",
  "ports",
];

/** Labels of the host page cards, without loading the cards. */
export const HOST_PAGE_CARD_LABELS: Record<string, string> = {
  cpu: "hostMetrics.cpuUsage",
  memory: "hostMetrics.memoryUsage",
  swap: "hostMetrics.swapUsage",
  disk: "hostMetrics.diskUsage",
  network: "hostMetrics.networkInterfaces",
  uptime: "hostMetrics.uptime",
  system: "hostMetrics.systemInfo",
  processes: "hostMetrics.processes",
  ports: "hostMetrics.ports.title",
};
