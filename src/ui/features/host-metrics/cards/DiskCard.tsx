import { DiskPerformance } from "./PerformanceDetails";
import { chartHeight } from "@/features/host-metrics/card-settings-context.js";
import { useCardSettings } from "@/features/host-metrics/card-settings-context.js";
import { Card } from "@/components/card";
import { HistoryChart } from "./HistoryChart";
import { LiveUsage } from "./LiveUsage";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { useState, useMemo } from "react";
import { DatabaseIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { FilesystemPicker } from "./FilesystemPicker";
import { presentStats } from "../process-view";
import { useHistoryRange } from "@/features/host-metrics/cards/use-history-range.js";
import { ChartMenu } from "../compare/ChartMenu";

/**
 * The filesystem the card shows: the picked one, or the main one. It goes
 * back to the main one when the picked one is gone.
 */
function useShownFilesystem(metrics: ServerMetrics | null) {
  const filesystems = useMemo(
    () => metrics?.disk?.filesystems ?? [],
    [metrics?.disk?.filesystems],
  );
  const [picked, setPicked] = useState<string | null>(null);
  const selectedMount =
    filesystems.length === 0 || filesystems.some((fs) => fs.mount === picked)
      ? picked
      : null;
  const mount = selectedMount ?? metrics?.disk?.mount ?? null;
  const chosen =
    selectedMount === null
      ? null
      : (filesystems.find((fs) => fs.mount === mount) ?? null);
  return {
    filesystems,
    mount,
    pick: setPicked,
    isMain: chosen === null,
    // A filesystem and the whole disk card carry the same figures.
    figures: chosen ?? metrics?.disk,
  };
}

/** Used, available and inodes under the percentage. */
function diskStats(
  t: (key: string) => string,
  figures: ReturnType<typeof useShownFilesystem>["figures"],
) {
  const { usedHuman, totalHuman, availableHuman, inodesPercent } =
    figures ?? {};
  return presentStats([
    {
      caption: t("hostMetrics.disk"),
      value: usedHuman && totalHuman ? `${usedHuman}/${totalHuman}` : null,
    },
    { caption: t("hostMetrics.available"), value: availableHuman },
    {
      caption: t("hostMetrics.inodes"),
      value: inodesPercent == null ? null : `${Math.round(inodesPercent)}%`,
    },
  ]);
}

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
  const { filesystems, mount, pick, isMain, figures } =
    useShownFilesystem(metrics);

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
              value={mount}
              onChange={pick}
            />
          )}
          <ChartMenu hostId={hostId} metric="disk" />
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {activeTab === "live" && (
          <LiveUsage
            percent={figures?.percent ?? null}
            caption={mount ?? undefined}
            stats={settings.showDetails !== false ? diskStats(t, figures) : []}
            label={t("hostMetrics.diskUsage")}
            color="var(--tmx-error)"
            points={isMain ? history : []}
            timestamps={isMain ? liveTimes : []}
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
