import { MemoryPerformance } from "./PerformanceDetails";
import { chartHeight } from "@/features/host-metrics/card-settings-context.js";
import { useCardSettings } from "@/features/host-metrics/card-settings-context.js";
import { Card } from "@/components/card";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { MeterIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { useHistoryRange } from "@/features/host-metrics/cards/use-history-range.js";
import { memParts } from "../live-metrics";
import { presentStats } from "../process-view";
import { HistoryChart } from "./HistoryChart";
import { LiveUsage } from "./LiveUsage";

import { kit } from "@/components/kit-looks";
import { ChartMenu } from "../compare/ChartMenu";
/** How much of the used part is file cache the host can give back. */
function MemoryMix({
  memory,
}: {
  memory: ServerMetrics["memory"] | undefined;
}) {
  const { t } = useTranslation();
  const parts =
    memory?.totalGiB && memory.freeGiB != null
      ? memParts(memory.totalGiB, memory.freeGiB, memory.cachedGiB ?? 0)
      : null;
  if (!parts || memory?.cachedGiB == null) return null;
  return (
    <div className="flex flex-col gap-1">
      <div className={`flex h-2 w-full ${kit.hoverFill}`}>
        <div className={kit.accentFill} style={{ width: `${parts.used}%` }} />
        <div className={kit.accentFill} style={{ width: `${parts.cache}%` }} />
      </div>
      <div className="font-mono text-small text-fg-dim">
        {t("hostMetrics.memoryMix", { cache: memory.cachedGiB.toFixed(1) })}
      </div>
    </div>
  );
}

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

  const usedGiB = metrics?.memory?.usedGiB ?? null;
  const totalGiB = metrics?.memory?.totalGiB ?? null;
  const known = usedGiB !== null && totalGiB !== null;
  const stats = presentStats([
    {
      caption: t("hostMetrics.memory"),
      value: known ? `${usedGiB.toFixed(1)}/${totalGiB.toFixed(1)}G` : null,
    },
    {
      caption: t("hostMetrics.free"),
      value: known ? `${(totalGiB - usedGiB).toFixed(1)}G` : null,
    },
  ]);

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
            percent={metrics?.memory?.percent ?? null}
            stats={settings.showDetails !== false ? stats : []}
            label={t("hostMetrics.memoryUsage")}
            color="var(--tmx-warn)"
            points={history}
            timestamps={liveTimes}
            chartHeight={chartHeight(settings, 110)}
          >
            {settings.showBreakdown !== false && (
              <MemoryMix memory={metrics?.memory} />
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
