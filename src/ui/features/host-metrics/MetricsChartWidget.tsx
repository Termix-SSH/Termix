import { WidgetTitle } from "@/lib/widget-title";
import { runVisibleInterval } from "@/lib/visible-interval";
import { LoadingState } from "@/components/loading-state";
import { useEffect, useState, useRef } from "react";
import { GraphIcon } from "@/components/icons";
import { useHost, useTranslation } from "@/app-api";
import { MetricsChartEditForm } from "./MetricsChartEditForm";
import {
  GRID_SIZE,
  type MetricsChartConfig,
  type MetricsChartMetric,
  type WidgetComponentProps,
  type WidgetDefinition,
} from "../../../types/host-metrics/homepage.js";
import { type MetricsHistoryRow, useHostMetricsApi } from "./host-metrics-api";
import { tokenColor } from "@/theme/token-color";
import { netRate } from "../../../types/host-metrics/net-rate.js";

function getAccentColor(): string {
  return tokenColor("accent");
}

/** The values to draw. Network samples are counters, so they become MB/s. */
export function metricValues(
  rows: MetricsHistoryRow[],
  metric: MetricsChartMetric,
): number[] {
  const value = (row: MetricsHistoryRow, i: number): number | null => {
    switch (metric) {
      case "cpu":
        return row.cpu_percent;
      case "memory":
        return row.mem_percent;
      case "swap":
        return row.swap_percent ?? null;
      case "disk":
        return row.disk_percent;
      case "net_rx":
      case "net_tx": {
        if (i === 0) return null;
        const column = metric === "net_rx" ? "net_rx_bytes" : "net_tx_bytes";
        const seconds =
          (Date.parse(row.ts) - Date.parse(rows[i - 1].ts)) / 1000;
        const rate = netRate(rows[i - 1][column], row[column], seconds);
        return rate === null ? null : rate / 1_000_000;
      }
    }
  };
  return rows.map(value).filter((v): v is number => v != null);
}

function getMetricLabel(
  metric: MetricsChartMetric,
  t: (k: string) => string,
): string {
  switch (metric) {
    case "cpu":
      return t("homeWidgets.metricCpu");
    case "memory":
      return t("homeWidgets.metricMemory");
    case "swap":
      return t("hostMetrics.swapUsage");
    case "disk":
      return t("homeWidgets.metricDisk");
    case "net_rx":
      return "RX MB/s";
    case "net_tx":
      return "TX MB/s";
  }
}

function getMetricUnit(metric: MetricsChartMetric): string {
  if (metric === "net_rx" || metric === "net_tx") return " MB/s";
  return "%";
}

interface SparklineProps {
  values: number[];
  width: number;
  height: number;
  color: string;
  /** The lowest top of the scale, so noise does not fill the chart. */
  floor: number;
}

function Sparkline({ values, width, height, color, floor }: SparklineProps) {
  if (values.length < 2) return null;
  const max = Math.max(...values, floor);
  const min = 0;
  const range = max - min;
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * width;
    const y = height - ((v - min) / range) * height;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const polyPts = [`0,${height}`, ...pts, `${width},${height}`].join(" ");

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="overflow-visible"
    >
      <defs>
        <linearGradient
          id={`mg-${color.replace("#", "")}`}
          x1="0"
          y1="0"
          x2="0"
          y2="1"
        >
          <stop offset="0%" stopColor={color} stopOpacity="0.3" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <polygon points={polyPts} fill={`url(#mg-${color.replace("#", "")})`} />
      <polyline
        points={pts.join(" ")}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MetricsChartWidget({
  widget,
  config,
}: WidgetComponentProps<MetricsChartConfig>) {
  const { getMetricsHistory } = useHostMetricsApi();
  const { t } = useTranslation();
  const { hostId, metric, range, showCurrentValue } = config;
  const hostName = useHost(hostId || undefined)?.name ?? null;
  const [values, setValues] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const containerRef = useRef<HTMLDivElement>(null);
  const [dims, setDims] = useState({ w: 0, h: 0 });

  useEffect(() => {
    if (!containerRef.current) return;
    const obs = new ResizeObserver((entries) => {
      const e = entries[0]?.contentRect;
      if (e) setDims({ w: Math.floor(e.width), h: Math.floor(e.height) });
    });
    obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const fetchData = () => {
      if (!hostId) return;
      getMetricsHistory(hostId, { range })
        .then((res) => {
          setValues(metricValues(res.rows, metric));
          setLoading(false);
        })
        .catch(() => setLoading(false));
    };
    fetchData();
    return runVisibleInterval(() => {
      void fetchData();
    }, 60_000);
  }, [hostId, metric, range, getMetricsHistory]);

  const accent = getAccentColor();
  const current = values.length > 0 ? values[values.length - 1] : null;
  const unit = getMetricUnit(metric);
  const label = getMetricLabel(metric, t);

  if (!hostId) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-fg-dim">
        {t("homeWidgets.noHostSelected")}
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle title={widget.title} icon={<GraphIcon size={12} />} />
      <div className="flex flex-col flex-1 p-2 gap-1 overflow-hidden">
        <div className="flex items-center justify-between gap-1 shrink-0">
          <div className="flex flex-col min-w-0">
            <span className="text-small font-strong text-fg truncate">
              {hostName ?? `Host #${hostId}`}
            </span>
            <span className="flex gap-2 text-small text-fg-dim">
              <span className="truncate">{label}</span>
              <span className="shrink-0">{range}</span>
            </span>
          </div>
          {showCurrentValue && current != null && (
            <span
              className="text-normal font-strong tabular-nums shrink-0"
              style={{ color: accent }}
            >
              {metric === "net_rx" || metric === "net_tx"
                ? current.toFixed(2)
                : Math.round(current)}
              {unit}
            </span>
          )}
        </div>

        <div ref={containerRef} dir="ltr" className="flex-1 min-h-0 relative">
          {loading ? (
            <LoadingState compact label={t("homeWidgets.loading")} />
          ) : values.length < 2 ? (
            <div className="absolute inset-0 flex items-center justify-center text-small text-fg-dim">
              {t("homeWidgets.noData")}
            </div>
          ) : (
            dims.w > 0 &&
            dims.h > 0 && (
              <Sparkline
                values={values}
                width={dims.w}
                height={dims.h}
                color={accent}
                floor={metric.startsWith("net_") ? 0.01 : 1}
              />
            )
          )}
        </div>
      </div>
    </div>
  );
}

/** Registered by the plugin while it runs. */
export const metricsChartWidget: WidgetDefinition<MetricsChartConfig> = {
  id: "metrics_chart",
  name: "Metrics Chart",
  description: "Historical CPU, memory, disk, or network chart for a host",
  category: "monitoring",
  icon: <GraphIcon size={16} />,
  defaultConfig: {
    hostId: 0,
    metric: "cpu",
    range: "1h",
    showCurrentValue: true,
  },
  defaultSize: { w: GRID_SIZE * 12, h: GRID_SIZE * 6 },
  minSize: { w: GRID_SIZE * 6, h: GRID_SIZE * 4 },
  components: { view: MetricsChartWidget, editForm: MetricsChartEditForm },
};
