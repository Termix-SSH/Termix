import { DiskPerformance } from "./PerformanceDetails";
import { chartHeight } from "@/features/host-metrics/card-settings-context.js";
import { useCardSettings } from "@/features/host-metrics/card-settings-context.js";
import { Card } from "@/components/card";
import { HistoryChart } from "./HistoryChart";
import { LiveUsage } from "./LiveUsage";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { useState, useEffect, useMemo } from "react";
import { DatabaseIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { FilesystemPicker } from "./FilesystemPicker";
import { useHistoryRange } from "@/features/host-metrics/cards/use-history-range.js";
import { ChartMenu } from "../compare/ChartMenu";

export function DiskCard({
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

  const filesystems = useMemo(
    () => metrics?.disk?.filesystems ?? [],
    [metrics?.disk?.filesystems],
  );
  const defaultMount = metrics?.disk?.mount ?? null;
  const [selectedMount, setSelectedMount] = useState<string | null>(null);

  // Drop a stale selection if the mount disappears between polls, so the card
  // falls back to the primary filesystem instead of rendering nothing.
  useEffect(() => {
    if (
      selectedMount !== null &&
      filesystems.length > 0 &&
      !filesystems.some((fs) => fs.mount === selectedMount)
    ) {
      setSelectedMount(null);
    }
  }, [filesystems, selectedMount]);

  const activeMount = selectedMount ?? defaultMount;
  const activeFs = filesystems.find((fs) => fs.mount === activeMount) ?? null;
  const isCustomMount = selectedMount !== null && activeFs !== null;

  const percent = isCustomMount
    ? activeFs.percent
    : (metrics?.disk?.percent ?? null);
  const usedHuman = isCustomMount
    ? activeFs.usedHuman
    : (metrics?.disk?.usedHuman ?? null);
  const totalHuman = isCustomMount
    ? activeFs.totalHuman
    : (metrics?.disk?.totalHuman ?? null);
  const availableHuman = isCustomMount
    ? activeFs.availableHuman
    : (metrics?.disk?.availableHuman ?? null);
  const inodesPercent = isCustomMount
    ? activeFs.inodesPercent
    : metrics?.disk?.inodesPercent;

  return (
    <Card
      maxBodyHeight={activeTab === "live" ? 360 : undefined}
      title={t("hostMetrics.diskUsage")}
      icon={<DatabaseIcon className="size-icon" />}
      actions={
        <div className="flex items-center gap-1">
          {activeTab === "live" && (
            <FilesystemPicker
              filesystems={filesystems}
              value={activeMount}
              onChange={setSelectedMount}
            />
          )}
          <ChartMenu hostId={hostId} metric="disk" />
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {activeTab === "live" && (
          <LiveUsage
            percent={percent}
            caption={activeMount ?? undefined}
            stats={
              settings.showDetails !== false
                ? [
                    ...(usedHuman && totalHuman
                      ? [
                          {
                            caption: t("hostMetrics.disk"),
                            value: `${usedHuman}/${totalHuman}`,
                          },
                        ]
                      : []),
                    ...(availableHuman
                      ? [
                          {
                            caption: t("hostMetrics.available"),
                            value: availableHuman,
                          },
                        ]
                      : []),
                    ...(inodesPercent != null
                      ? [
                          {
                            caption: t("hostMetrics.inodes"),
                            value: `${Math.round(inodesPercent)}%`,
                          },
                        ]
                      : []),
                  ]
                : []
            }
            label={t("hostMetrics.diskUsage")}
            color="var(--tmx-error)"
            points={isCustomMount ? [] : history}
            timestamps={isCustomMount ? [] : liveTimes}
            chartHeight={chartHeight(settings, 80)}
          />
        )}
        {activeTab === "live" && (
          <DiskPerformance metrics={metrics} hostId={hostId} />
        )}
        {activeTab !== "live" && (
          <HistoryChart
            metric="disk_percent"
            label={t("hostMetrics.diskUsage")}
            color="var(--tmx-error)"
          />
        )}
      </div>
    </Card>
  );
}
