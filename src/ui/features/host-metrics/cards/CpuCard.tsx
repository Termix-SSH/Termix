import { SmoothLineChart as LineChart } from "./SmoothCharts";
import { CpuPerformance } from "./PerformanceDetails";
import { useCardSettings, chartHeight } from "../card-settings";
import { MetricCard } from "@/components/metric-card";
import { type LineChartSeries } from "@/components/charts/LineChart";
import { LoadingState } from "@/components/loading-state";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { useState, useEffect } from "react";
import { Cpu } from "lucide-react";
import { loadColor } from "../process-view";
import { LiveUsage } from "./LiveUsage";
import { useTranslation } from "@/app-api";
import { type MetricsHistoryRow, useHostMetricsApi } from "../host-metrics-api";
import { CardTimeTabs, type HistoryTab } from "./CardTimeTabs";

export function CpuCard({
  metrics,
  history,
  timestamps: liveTimes = [],
  hostId,
}: {
  metrics: ServerMetrics | null;
  history: Array<number | null>;
  /** When each history point was taken. */
  timestamps?: string[];
  hostId: number | null;
}) {
  const { getMetricsHistory } = useHostMetricsApi();
  const { t } = useTranslation();
  const settings = useCardSettings();
  const [activeTab, setActiveTab] = useState<HistoryTab>("live");
  const [rows, setRows] = useState<MetricsHistoryRow[] | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (activeTab === "live" || hostId == null) return;
    let cancelled = false;
    setLoading(true);
    setRows(null);
    getMetricsHistory(hostId, { range: activeTab })
      .then((res) => {
        if (!cancelled) {
          setRows(res.rows);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, hostId]);

  const percent = metrics?.cpu?.percent ?? null;
  const cores = metrics?.cpu?.cores ?? null;
  const load = metrics?.cpu?.load ?? null;

  const series: LineChartSeries[] = [
    {
      key: "cpu",
      label: t("hostMetrics.cpuUsage"),
      color: "var(--accent-brand)",
      data: rows?.map((r) => r.cpu_percent) ?? [],
    },
  ];
  const timestamps = rows?.map((r) => r.ts) ?? [];

  return (
    <MetricCard
      scroll={activeTab === "live"}
      title={t("hostMetrics.cpuUsage")}
      icon={<Cpu className="size-3.5" />}
      action={
        hostId != null ? (
          <CardTimeTabs value={activeTab} onChange={setActiveTab} />
        ) : undefined
      }
    >
      <div className="flex flex-col gap-3">
        {activeTab === "live" && (
          <LiveUsage
            percent={percent}
            caption={
              settings.showCores !== false && cores !== null
                ? t("hostMetrics.cpuCores", { count: cores })
                : undefined
            }
            stats={
              settings.showLoad !== false && load
                ? [
                    { caption: "1m", value: load[0].toFixed(2) },
                    { caption: "5m", value: load[1].toFixed(2) },
                    { caption: "15m", value: load[2].toFixed(2) },
                  ]
                : []
            }
            label={t("hostMetrics.cpuUsage")}
            color="var(--accent-brand)"
            points={history}
            timestamps={liveTimes}
            chartHeight={chartHeight(settings, 110)}
          >
            {settings.showBreakdown !== false && metrics?.cpu?.mix && (
              <div className="flex flex-col gap-0.5">
                <div className="flex h-1.5 w-full bg-muted">
                  <div
                    className="bg-accent-brand"
                    style={{ width: `${metrics.cpu.mix.user}%` }}
                  />
                  <div
                    className="bg-accent-brand/70"
                    style={{ width: `${metrics.cpu.mix.system}%` }}
                  />
                  <div
                    className="bg-accent-brand/45"
                    style={{ width: `${metrics.cpu.mix.iowait}%` }}
                  />
                  <div
                    className="bg-accent-brand/25"
                    style={{ width: `${metrics.cpu.mix.steal}%` }}
                  />
                </div>
                <div className="font-mono text-[10px] text-muted-foreground">
                  {t("hostMetrics.cpuMix", {
                    user: metrics.cpu.mix.user.toFixed(0),
                    system: metrics.cpu.mix.system.toFixed(0),
                    iowait: metrics.cpu.mix.iowait.toFixed(0),
                    steal: metrics.cpu.mix.steal.toFixed(0),
                  })}
                </div>
              </div>
            )}
            {settings.showCores !== false &&
              metrics?.cpu?.perCore &&
              metrics.cpu.perCore.length > 0 && (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-x-4 gap-y-0.5">
                  {metrics.cpu.perCore.map((c, i) => (
                    <div
                      key={i}
                      className="flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground"
                    >
                      <span className="w-5 shrink-0">
                        #{metrics.cpu.coreIds?.[i] ?? i}
                      </span>
                      <div className="h-1.5 flex-1 bg-muted">
                        <div
                          className={
                            "h-full transition-[width] duration-700 ease-out motion-reduce:transition-none " +
                            loadColor(c)
                          }
                          style={{ width: `${c ?? 0}%` }}
                        />
                      </div>
                      <span className="w-7 shrink-0 text-right">
                        {c == null ? "-" : `${c.toFixed(0)}%`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
          </LiveUsage>
        )}
        {activeTab === "live" && (
          <CpuPerformance metrics={metrics} hostId={hostId} />
        )}
        {activeTab !== "live" && (
          <>
            {loading && <LoadingState compact label={t("common.loading")} />}
            {!loading && rows !== null && rows.length === 0 && (
              <div className="flex h-36 items-center justify-center text-xs text-muted-foreground">
                {t("metricsHistory.noData")}
              </div>
            )}
            {!loading && rows !== null && rows.length > 0 && (
              <LineChart
                series={series}
                timestamps={timestamps}
                domain={[0, 100]}
                yFormatter={(v) => `${v.toFixed(0)}%`}
                height={chartHeight(settings, 300)}
              />
            )}
          </>
        )}
      </div>
    </MetricCard>
  );
}
