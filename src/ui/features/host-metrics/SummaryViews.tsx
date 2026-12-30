import { formatBytes } from "@/lib/format";
import {
  usePermission,
  useTranslation,
  type DataBar,
  type DataResult,
  type DataStat,
  type DataTone,
  type DataValue,
} from "@/app-api";
import type { MetricsSummaryStore } from "./summary-store";
import { useMetricsSummary } from "./summary-store";
import { hostHasMetrics } from "./host-filter";
import type { HealthLevel } from "./host-metrics-api";
import { useDashboardHealth, type HealthSummaryStore } from "./health-summary";
import type { DashboardHealth } from "./host-metrics-api";
import type { ServerMetrics } from "../../../types/host-metrics/metrics.js";

const HEALTH_TONE: Record<HealthLevel, DataTone> = {
  ok: "default",
  warn: "warn",
  crit: "bad",
};
// Room for a few checks next to the bars; the rest are counted.
const MAX_ROW_CHECKS = 3;

/** The widget fields the live sample can refresh; the rest keep the regular value. */
const LIVE_METRICS = ["cpu", "memory", "network", "processes"];

const PROCESSES = ["processes"];

type MetricKey =
  "cpu" | "memory" | "disk" | "uptime" | "system" | "network" | "processes";

/** A percent from the API as a 0..1 share, or null. */
function share(percent: number | null | undefined): number | null {
  return typeof percent === "number" && Number.isFinite(percent)
    ? Math.max(0, Math.min(100, percent)) / 100
    : null;
}

function hostIdOf(context: Record<string, unknown>): number | null {
  return Number(context.hostId) || null;
}

type Translate = (key: string) => string;

/** The first few dashboard health checks of a host, and how many are left. */
function checkValues(checks: DashboardHealth["checks"]): DataValue[] {
  const shown = checks.slice(0, MAX_ROW_CHECKS);
  if (shown.length === 0) return [];
  const values: DataValue[] = [
    {
      shape: "stat",
      items: shown.map((check) => ({
        label: check.name,
        value: check.detail || "-",
        tone: HEALTH_TONE[check.level],
        tooltip: `${check.name}: ${check.detail ?? ""}`,
      })),
    },
  ];
  if (checks.length > shown.length)
    values.push({ shape: "text", text: `+${checks.length - shown.length}` });
  return values;
}

/** CPU, RAM and disk bars. Unknown values keep their place, so rows line up while they load. */
function usageBars(t: Translate, metrics: ServerMetrics | null): DataValue {
  const all = [
    { label: t("dashboard.cpu"), value: share(metrics?.cpu?.percent) },
    { label: t("dashboard.ram"), value: share(metrics?.memory?.percent) },
    { label: t("dashboardTab.disk"), value: share(metrics?.disk?.percent) },
  ];
  const known = all.filter((item) => item.value !== null);
  return { shape: "bars", items: known.length > 0 ? known : all };
}

/**
 * CPU, RAM and disk bars plus dashboard health checks for a host row
 * ("dashboard.hostRow", a data slot). Runs once per row on screen.
 */
export function createDashboardRowValue(
  store: MetricsSummaryStore,
  health: HealthSummaryStore,
) {
  return function useDashboardRowValue(
    context: Record<string, unknown>,
  ): DataResult {
    const { t } = useTranslation();
    const allowed = usePermission("use");
    const hostId = hostIdOf(context);
    const online = context.online === true;
    const wanted = hostHasMetrics(context.host) && !context.statColumns;
    const metrics = useMetricsSummary(
      store,
      allowed && online && wanted ? hostId : null,
    );
    const checks =
      useDashboardHealth(health, allowed && online ? hostId : null)?.checks ??
      [];
    if (!allowed) return null;

    const values = checkValues(checks);
    if (wanted) values.push(usageBars(t, online ? metrics : null));
    return values.length > 0 ? values : null;
  };
}

/**
 * The status badge of a dashboard host row ("dashboard.hostRowBadge"). A
 * dashboard check that warns or fails replaces the layout's badge; null
 * leaves the layout's own badge.
 */
export function createDashboardBadgeValue(health: HealthSummaryStore) {
  return function useDashboardBadgeValue(
    context: Record<string, unknown>,
  ): DataResult {
    const { t } = useTranslation();
    const allowed = usePermission("use");
    const summary = useDashboardHealth(
      health,
      allowed && context.online === true ? hostIdOf(context) : null,
    );
    if (!summary || summary.level === "ok") return null;
    const problems = summary.checks.filter((check) => check.level !== "ok");
    return {
      shape: "badge",
      label: t(
        summary.level === "crit"
          ? "hostMetrics.health.failing"
          : "hostMetrics.health.warning",
      ),
      tone: summary.level === "crit" ? "bad" : "warn",
      tooltip: problems
        .map((check) => `${check.name}: ${check.detail ?? ""}`)
        .join("\n"),
    };
  };
}

/** Stats with a value; empty ones are left out. */
function stats(items: Array<DataStat | false>): DataValue | null {
  const kept = items.filter(
    (item): item is DataStat =>
      item !== false && item.value !== null && item.value !== "",
  );
  return kept.length > 0 ? { shape: "stat", items: kept } : null;
}

/** The bars the widget asked for. */
function homeBars(
  t: Translate,
  shown: MetricKey[],
  metrics: ServerMetrics,
): DataValue | null {
  const { cpu, memory, disk } = metrics;
  const bars: Partial<Record<MetricKey, DataBar>> = {
    cpu: {
      label: t("homeWidgets.metricCpu"),
      value: share(cpu?.percent),
      detail: cpu?.cores ? `${cpu.cores}c` : undefined,
    },
    memory: {
      label: t("homeWidgets.metricMemory"),
      value: share(memory?.percent),
      detail:
        memory?.usedGiB != null && memory?.totalGiB != null
          ? `${memory.usedGiB.toFixed(1)}/${memory.totalGiB.toFixed(1)} GiB`
          : undefined,
    },
    disk: {
      label: t("homeWidgets.metricDisk"),
      value: share(disk?.percent),
      detail:
        disk?.usedHuman && disk?.totalHuman
          ? `${disk.usedHuman}/${disk.totalHuman}`
          : undefined,
    },
  };
  const items = Object.entries(bars)
    .filter(([key]) => shown.includes(key as MetricKey))
    .map(([, bar]) => bar);
  return items.length > 0 ? { shape: "bars", items } : null;
}

function homeInfo(
  t: Translate,
  shown: MetricKey[],
  metrics: ServerMetrics,
): DataValue | null {
  const system = shown.includes("system");
  return stats([
    shown.includes("uptime") && {
      label: t("homeWidgets.metricUptime"),
      value: metrics.uptime?.formatted ?? null,
    },
    system && {
      label: t("homeWidgets.metricOs"),
      value: metrics.system?.os ?? null,
    },
    system && {
      label: t("homeWidgets.metricKernel"),
      value: metrics.system?.kernel ?? null,
    },
    system && {
      label: t("homeWidgets.metricHostname"),
      value: metrics.system?.hostname ?? null,
    },
  ]);
}

function homeNetwork(t: Translate, metrics: ServerMetrics): DataValue[] {
  const interfaces = metrics.network?.interfaces ?? [];
  const sum = (pick: (iface: (typeof interfaces)[number]) => unknown) =>
    interfaces.reduce((total, iface) => {
      const raw = pick(iface);
      return raw ? total + parseFloat(String(raw)) : total;
    }, 0);
  const totalRx = sum((iface) => iface.rxBytes);
  const totalTx = sum((iface) => iface.txBytes);
  const network = stats([
    ...interfaces.slice(0, 3).map((iface) => ({
      label: iface.name,
      value: iface.ip || iface.state || null,
    })),
    (totalRx > 0 || totalTx > 0) && {
      label: "RX/TX",
      value: `${formatBytes(totalRx, { digits: 1 })} / ${formatBytes(totalTx, { digits: 1 })}`,
    },
  ]);
  return network
    ? [{ shape: "text", text: t("homeWidgets.metricNetwork") }, network]
    : [];
}

function homeProcesses(
  t: Translate,
  processes: NonNullable<ServerMetrics["processes"]>,
): DataValue | null {
  const running =
    processes.running != null
      ? `, ${processes.running} ${t("homeWidgets.metricProcessesRunning")}`
      : "";
  return stats([
    {
      label: t("homeWidgets.metricProcesses"),
      value: `${processes.total ?? "?"} ${t("homeWidgets.metricProcessesTotal")}${running}`,
    },
    ...(processes.top ?? []).slice(0, 3).map((proc) => ({
      label: String(proc.command),
      value: `${proc.cpu}%`,
    })),
  ]);
}

/** Everything the widget asked for, from one sample. */
function homeValues(
  t: Translate,
  shown: MetricKey[],
  metrics: ServerMetrics,
): DataValue[] {
  return [
    homeBars(t, shown, metrics),
    homeInfo(t, shown, metrics),
    ...(shown.includes("network") ? homeNetwork(t, metrics) : []),
    shown.includes("processes") && metrics.processes
      ? homeProcesses(t, metrics.processes)
      : null,
  ].filter((value) => value !== null);
}

/**
 * The numbers under the homepage's host status widget
 * (its hostMetrics slot). The widget says which metrics it shows.
 */
export function createHomepageValue(store: MetricsSummaryStore) {
  return function useHomepageValue(
    context: Record<string, unknown>,
  ): DataResult {
    const { t } = useTranslation();
    const allowed = usePermission("use");
    const hostId = hostIdOf(context);
    const shown = (
      Array.isArray(context.shownMetrics) ? context.shownMetrics : []
    ) as MetricKey[];
    const online = context.online === true;
    const metrics = useMetricsSummary(
      store,
      allowed ? hostId : null,
      online && shown.some((m) => LIVE_METRICS.includes(m)),
      shown.includes("processes") ? PROCESSES : undefined,
    );
    if (!allowed || shown.length === 0) return null;
    if (!metrics) {
      return online
        ? { shape: "text", text: t("homeWidgets.metricsNotAvailable") }
        : null;
    }
    const values = homeValues(t, shown, metrics);
    return values.length > 0 ? values : null;
  };
}
