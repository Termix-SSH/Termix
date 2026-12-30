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
/** Where the busy time went: user, system, waiting on disk and taken by the hypervisor. */
function CpuMixBar({ mix }: { mix: NonNullable<ServerMetrics["cpu"]["mix"]> }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1">
      <div className={`flex h-2 w-full ${kit.hoverFill}`}>
        <div className={kit.accentFill} style={{ width: `${mix.user}%` }} />
        <div className={kit.accentFill} style={{ width: `${mix.system}%` }} />
        <div className={kit.accentFill} style={{ width: `${mix.iowait}%` }} />
        <div className={kit.selected} style={{ width: `${mix.steal}%` }} />
      </div>
      <div className="font-mono text-small text-fg-dim">
        {t("hostMetrics.cpuMix", {
          user: mix.user.toFixed(0),
          system: mix.system.toFixed(0),
          iowait: mix.iowait.toFixed(0),
          steal: mix.steal.toFixed(0),
        })}
      </div>
    </div>
  );
}

function CoreGrid({
  perCore,
  coreIds,
}: {
  perCore: ServerMetrics["cpu"]["perCore"];
  coreIds: ServerMetrics["cpu"]["coreIds"];
}) {
  if (!perCore?.length) return null;
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--tmx-form-label)),1fr))] gap-x-4 gap-y-1">
      {perCore.map((c, i) => (
        <div
          key={i}
          className="flex items-center gap-1 font-mono text-small text-fg-dim"
        >
          <span className="w-control shrink-0">#{coreIds?.[i] ?? i}</span>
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
  );
}

/** The number, breakdown, cores and hardware of the live view. */
function CpuLive({
  metrics,
  history,
  timestamps,
  hostId,
}: {
  metrics: ServerMetrics | null;
  history: Array<number | null>;
  timestamps: string[];
  hostId: number | null;
}) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const cores = metrics?.cpu?.cores ?? null;
  const load = metrics?.cpu?.load ?? null;
  return (
    <>
      <LiveUsage
        percent={metrics?.cpu?.percent ?? null}
        caption={
          settings.showCores !== false && cores !== null
            ? t("hostMetrics.cpuCores", { count: cores })
            : undefined
        }
        stats={
          settings.showLoad !== false && load
            ? ["1m", "5m", "15m"].map((caption, i) => ({
                caption,
                value: load[i].toFixed(2),
              }))
            : []
        }
        label={t("hostMetrics.cpuUsage")}
        color="var(--tmx-accent)"
        points={history}
        timestamps={timestamps}
        chartHeight={chartHeight(settings, 110)}
      >
        {settings.showBreakdown !== false && metrics?.cpu?.mix && (
          <CpuMixBar mix={metrics.cpu.mix} />
        )}
        {settings.showCores !== false && (
          <CoreGrid
            perCore={metrics?.cpu?.perCore}
            coreIds={metrics?.cpu?.coreIds}
          />
        )}
      </LiveUsage>
      <CpuPerformance metrics={metrics} hostId={hostId} />
    </>
  );
}

export function CpuCard({
  metrics,
  history,
  timestamps = [],
  hostId,
}: {
  metrics: ServerMetrics | null;
  history: Array<number | null>;
  /** When each history point was taken. */
  timestamps?: string[];
  hostId: number | null;
}) {
  const { t } = useTranslation();
  const { range: activeTab } = useHistoryRange();

  return (
    <Card
      maxBodyHeight={activeTab === "live" ? 360 : undefined}
      actions={<ChartMenu hostId={hostId} metric="cpu" />}
      title={t("hostMetrics.cpuUsage")}
      icon={<CpuIcon className="size-icon" />}
    >
      <div className="flex flex-col gap-3">
        {activeTab === "live" ? (
          <CpuLive
            metrics={metrics}
            history={history}
            timestamps={timestamps}
            hostId={hostId}
          />
        ) : (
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
