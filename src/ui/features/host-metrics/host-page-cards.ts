import type { HostMetricsCardId } from "../../../types/host-metrics/host-metrics.js";

/** Cards offered as host Overview tiles, with no history to load first. */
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
  "temperature",
  "login_stats",
];

/** Labels of the host page cards, without loading the cards. */
export const HOST_PAGE_CARD_LABELS: Record<string, string> = {
  cpu: "hostMetrics.hostPage.cpu",
  memory: "hostMetrics.hostPage.memory",
  swap: "hostMetrics.hostPage.swap",
  disk: "hostMetrics.hostPage.disk",
  network: "hostMetrics.hostPage.network",
  uptime: "hostMetrics.hostPage.uptime",
  system: "hostMetrics.hostPage.system",
  processes: "hostMetrics.hostPage.processes",
  ports: "hostMetrics.hostPage.ports",
  temperature: "hostMetrics.hostPage.temperature",
  login_stats: "hostMetrics.hostPage.logins",
};
