import { SmoothLineChart as LineChart } from "./SmoothCharts";
import { MemoryPerformance } from "./PerformanceDetails";
import { chartHeight } from "@/features/host-metrics/card-settings-context.js";
import { useCardSettings } from "@/features/host-metrics/card-settings-context.js";
import { Card } from "@/components/card";
import { type LineChartSeries } from "@/components/charts/LineChart";
import { LoadingState } from "@/components/loading-state";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { MeterIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { useHistoryRange } from "@/features/host-metrics/cards/use-history-range.js";
import { memParts } from "../live-metrics";
import { LiveUsage } from "./LiveUsage";

import { kit } from "@/components/kit-looks";
import { ChartMenu } from "../compare/ChartMenu";
export function MemoryCard({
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
  const { t } = useTranslation();
  const settings = useCardSettings();
  const { range: activeTab, rows, loading } = useHistoryRange();

  const percent = metrics?.memory?.percent ?? null;
  const usedGiB = metrics?.memory?.usedGiB ?? null;
  const totalGiB = metrics?.memory?.totalGiB ?? null;
  const freeGiB =
    usedGiB !== null && totalGiB !== null ? totalGiB - usedGiB : null;
  const parts =
    totalGiB && metrics?.memory?.freeGiB != null
      ? memParts(
          totalGiB,
          metrics.memory.freeGiB,
          metrics.memory.cachedGiB ?? 0,
        )
      : null;

  const series: LineChartSeries[] = [
    {
      key: "mem",
      label: t("hostMetrics.memoryUsage"),
      color: "var(--tmx-warn)",
      data: rows?.map((r) => r.mem_percent) ?? [],
    },
  ];
  const timestamps = rows?.map((r) => r.ts) ?? [];

  return (
    <Card
      maxBodyHeight={activeTab === "live" ? 360 : undefined}
      actions={<ChartMenu hostId={hostId} metric="memory" />}
      title={t("hostMetrics.memoryUsage")}
      icon={<MeterIcon className="size-icon" />}
    >
      <div className="flex flex-col gap-3">
        {activeTab === "live" && (
          <LiveUsage
            percent={percent}
            stats={
              settings.showDetails !== false
                ? [
                    ...(usedGiB !== null && totalGiB !== null
                      ? [
                          {
                            caption: t("hostMetrics.memory"),
                            value: `${usedGiB.toFixed(1)}/${totalGiB.toFixed(1)}G`,
                          },
                        ]
                      : []),
                    ...(freeGiB !== null
                      ? [
                          {
                            caption: t("hostMetrics.free"),
                            value: `${freeGiB.toFixed(1)}G`,
                          },
                        ]
                      : []),
                  ]
                : []
            }
            label={t("hostMetrics.memoryUsage")}
            color="var(--tmx-warn)"
            points={history}
            timestamps={liveTimes}
            chartHeight={chartHeight(settings, 110)}
          >
            {settings.showBreakdown !== false &&
              parts &&
              metrics?.memory?.cachedGiB != null && (
                <div className="flex flex-col gap-1">
                  <div className={`flex h-2 w-full ${kit.hoverFill}`}>
                    <div
                      className={kit.accentFill}
                      style={{ width: `${parts.used}%` }}
                    />
                    <div
                      className={kit.accentFill}
                      style={{ width: `${parts.cache}%` }}
                    />
                  </div>
                  <div className="font-mono text-small text-fg-dim">
                    {t("hostMetrics.memoryMix", {
                      cache: metrics.memory.cachedGiB.toFixed(1),
                    })}
                  </div>
                </div>
              )}
          </LiveUsage>
        )}
        {activeTab === "live" && <MemoryPerformance metrics={metrics} />}
        {activeTab !== "live" && (
          <>
            {loading && <LoadingState compact label={t("common.loading")} />}
            {!loading && rows !== null && rows.length === 0 && (
              <div className="flex h-form-label items-center justify-center text-small text-fg-dim">
                {t("metricsHistory.noData")}
              </div>
            )}
            {!loading && rows !== null && rows.length > 0 && (
              <LineChart
                series={series}
                timestamps={timestamps}
                domain={[0, 100]}
                yFormatter={(v) => `${v.toFixed(0)}%`}
                height={chartHeight(settings, 160)}
              />
            )}
          </>
        )}
      </div>
    </Card>
  );
}
