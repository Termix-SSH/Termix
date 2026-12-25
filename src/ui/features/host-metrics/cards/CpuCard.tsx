import { CpuPerformance } from "./PerformanceDetails";
import { chartHeight } from "@/features/host-metrics/card-settings-context.js";
import { useCardSettings } from "@/features/host-metrics/card-settings-context.js";
import { Card } from "@/components/card";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { CpuIcon } from "@/components/icons";
import { loadColor } from "../process-view";
import { HistoryChart } from "./HistoryChart";
import { LiveUsage } from "./LiveUsage";
import { useTranslation } from "@/app-api";
import { useHistoryRange } from "@/features/host-metrics/cards/use-history-range.js";

import { kit } from "@/components/kit-looks";
import { ChartMenu } from "../compare/ChartMenu";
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
  const { t } = useTranslation();
  const settings = useCardSettings();
  const { range: activeTab } = useHistoryRange();

  const percent = metrics?.cpu?.percent ?? null;
  const cores = metrics?.cpu?.cores ?? null;
  const load = metrics?.cpu?.load ?? null;

  return (
    <Card
      maxBodyHeight={activeTab === "live" ? 360 : undefined}
      actions={<ChartMenu hostId={hostId} metric="cpu" />}
      title={t("hostMetrics.cpuUsage")}
      icon={<CpuIcon className="size-icon" />}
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
            color="var(--tmx-accent)"
            points={history}
            timestamps={liveTimes}
            chartHeight={chartHeight(settings, 110)}
          >
            {settings.showBreakdown !== false && metrics?.cpu?.mix && (
              <div className="flex flex-col gap-1">
                <div className={`flex h-2 w-full ${kit.hoverFill}`}>
                  <div
                    className={kit.accentFill}
                    style={{ width: `${metrics.cpu.mix.user}%` }}
                  />
                  <div
                    className={kit.accentFill}
                    style={{ width: `${metrics.cpu.mix.system}%` }}
                  />
                  <div
                    className={kit.accentFill}
                    style={{ width: `${metrics.cpu.mix.iowait}%` }}
                  />
                  <div
                    className={kit.selected}
                    style={{ width: `${metrics.cpu.mix.steal}%` }}
                  />
                </div>
                <div className="font-mono text-small text-fg-dim">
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
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--tmx-form-label)),1fr))] gap-x-4 gap-y-1">
                  {metrics.cpu.perCore.map((c, i) => (
                    <div
                      key={i}
                      className="flex items-center gap-1 font-mono text-small text-fg-dim"
                    >
                      <span className="w-control shrink-0">
                        #{metrics.cpu.coreIds?.[i] ?? i}
                      </span>
                      <div className={`h-2 flex-1 ${kit.hoverFill}`}>
                        <div
                          className={"h-full " + loadColor(c)}
                          style={{ width: `${c ?? 0}%` }}
                        />
                      </div>
                      <span className="w-control shrink-0 text-end">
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
          <HistoryChart
            metric="cpu_percent"
            label={t("hostMetrics.cpuUsage")}
            color="var(--tmx-accent)"
          />
        )}
      </div>
    </Card>
  );
}
