import { MemoryPerformance } from "./PerformanceDetails";
import { chartHeight } from "@/features/host-metrics/card-settings-context.js";
import { useCardSettings } from "@/features/host-metrics/card-settings-context.js";
import { Card } from "@/components/card";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { MeterIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { useHistoryRange } from "@/features/host-metrics/cards/use-history-range.js";
import { memParts } from "../live-metrics";
import { HistoryChart } from "./HistoryChart";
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
  const { range: activeTab } = useHistoryRange();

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
          <HistoryChart
            metric="mem_percent"
            label={t("hostMetrics.memoryUsage")}
            color="var(--tmx-warn)"
          />
        )}
      </div>
    </Card>
  );
}
