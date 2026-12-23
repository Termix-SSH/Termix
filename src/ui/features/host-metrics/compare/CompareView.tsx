import { useEffect, useMemo, useRef, useState } from "react";
import { useHosts, useTranslation, type PluginHostRecord } from "@/app-api";
import { ButtonGroup } from "@/components/button";
import { LineChart } from "@/components/charts/LineChart";
import { HostPickerView } from "@/components/host-picker";
import { LoadingState } from "@/components/loading-state";
import { Select } from "@/components/select";
import { InlineView } from "@/components/surface/surface-scope";
import { GraphIcon } from "@/components/icons";
import { formatRate } from "@/lib/format";
import {
  COMPARE_RANGES,
  HISTORY_METRICS,
  isNetMetric,
  MAX_COMPARE_HOSTS,
  type CompareRange,
  type CompareResult,
  type HistoryMetric,
} from "../../../../types/host-metrics/series.js";
import { useMetricsClock } from "../cards/SmoothCharts";
import { metricsEnabledFor } from "../host-filter";
import type { HostMetricsApi } from "../host-metrics-api";
import { METRIC_LABELS } from "./metric-label";

/** Lines past the fourth are dashed too, so color is never the only sign. */
const DASHED_FROM = 4;

/**
 * Gives each picked host a color it keeps while others come and go: the
 * lowest one not in use.
 */
export function assignSlots(
  picked: number[],
  previous: ReadonlyMap<number, number>,
): Map<number, number> {
  const next = new Map<number, number>();
  for (const id of picked) {
    const slot = previous.get(id);
    if (slot !== undefined) next.set(id, slot);
  }
  const used = new Set(next.values());
  for (const id of picked) {
    if (next.has(id)) continue;
    let slot = 0;
    while (used.has(slot)) slot++;
    used.add(slot);
    next.set(id, slot);
  }
  return next;
}

export function CompareView({
  api,
  initialHosts,
  initialMetric = "cpu",
  onClose,
}: {
  api: HostMetricsApi;
  initialHosts: number[];
  initialMetric?: HistoryMetric;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const clock = useMetricsClock();
  const { hosts } = useHosts();
  const choices = useMemo(
    () =>
      (hosts as Array<PluginHostRecord & { ip: string; folder?: string }>)
        .filter((host) => host.enableSsh && metricsEnabledFor(host))
        .map((host) => ({
          id: String(host.id),
          name: host.name,
          ip: host.ip,
          folder: host.folder,
        })),
    [hosts],
  );
  const [picked, setPicked] = useState(() =>
    initialHosts.slice(0, MAX_COMPARE_HOSTS),
  );
  const [metric, setMetric] = useState<HistoryMetric>(initialMetric);
  const [range, setRange] = useState<CompareRange>("24h");
  const [result, setResult] = useState<{
    key: string;
    data: CompareResult | null;
  } | null>(null);
  const slots = useRef(new Map<number, number>());
  slots.current = assignSlots(picked, slots.current);
  const key = `${picked.join(",")}|${metric}|${range}`;

  useEffect(() => {
    if (!picked.length) return;
    let cancelled = false;
    api
      .compareHosts(picked, metric, range)
      .then((data) => {
        if (!cancelled) setResult({ key, data });
      })
      .catch(() => {
        if (!cancelled) setResult({ key, data: null });
      });
    return () => {
      cancelled = true;
    };
    // key covers the hosts, metric and range.
  }, [key, api]);

  const current = result?.key === key ? result : null;
  const name = (hostId: number) => {
    const host = choices.find((choice) => Number(choice.id) === hostId);
    return host?.name || host?.ip || `#${hostId}`;
  };
  const series = (current?.data?.series ?? []).map((line) => {
    const slot = slots.current.get(line.hostId) ?? 0;
    return {
      key: String(line.hostId),
      label: name(line.hostId),
      color: `var(--tmx-chart-${slot + 1})`,
      dash: slot >= DASHED_FROM ? "6 3" : undefined,
      data: line.values,
    };
  });
  const net = isNetMetric(metric);
  const top = Math.max(
    1024,
    ...series.flatMap((line) => line.data.map((value) => value ?? 0)),
  );
  const empty = series.every((line) => line.data.every((v) => v === null));

  return (
    <InlineView
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("hostMetrics.compare.title")}
      icon={<GraphIcon className="size-icon" />}
    >
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-form-label max-w-full">
            <Select
              aria-label={t("hostMetrics.compare.metric")}
              value={metric}
              onChange={(event) =>
                setMetric(event.target.value as HistoryMetric)
              }
            >
              {HISTORY_METRICS.map((id) => (
                <option key={id} value={id}>
                  {t(METRIC_LABELS[id])}
                </option>
              ))}
            </Select>
          </div>
          <ButtonGroup
            label={t("hostMetrics.timeRange")}
            value={range}
            onChange={(next) => setRange(next as CompareRange)}
            items={COMPARE_RANGES.map((id) => ({ value: id, label: id }))}
          />
        </div>
        {!picked.length ? (
          <p className="text-small text-fg-dim">
            {t("hostMetrics.compare.pick")}
          </p>
        ) : !current ? (
          <LoadingState compact label={t("common.loading")} />
        ) : !current.data ? (
          <div role="alert" className="text-small text-error">
            {t("hostMetrics.compare.failed")}
          </div>
        ) : empty ? (
          <p className="text-small text-fg-dim">{t("metricsHistory.noData")}</p>
        ) : (
          <>
            <LineChart
              {...clock}
              endLabels
              series={series}
              timestamps={current.data.ts}
              domain={net ? [0, top] : [0, 100]}
              yFormatter={net ? formatRate : (v) => `${v.toFixed(0)}%`}
              height={280}
            />
            <ul
              className="flex flex-wrap gap-x-4 gap-y-1 text-small"
              aria-label={t("hostMetrics.compare.legend")}
            >
              {series.map((line) => (
                <li key={line.key} className="flex min-w-0 items-center gap-1">
                  <svg width="20" height="8" aria-hidden="true">
                    <line
                      x1="0"
                      y1="4"
                      x2="20"
                      y2="4"
                      stroke={line.color}
                      strokeWidth="2"
                      strokeDasharray={line.dash}
                    />
                  </svg>
                  <span className="truncate">{line.label}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="text-small text-fg-dim">
          {t("hostMetrics.compare.limit", { count: MAX_COMPARE_HOSTS })}
        </p>
        <HostPickerView
          hosts={choices}
          value={picked}
          onChange={(ids) => setPicked(ids.slice(0, MAX_COMPARE_HOSTS))}
          label={t("hostMetrics.compare.hosts")}
        />
      </div>
    </InlineView>
  );
}
