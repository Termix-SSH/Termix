import { useTranslation } from "@/app-api";
import { LoadingState } from "@/components/loading-state";
import {
  chartHeight,
  useCardSettings,
} from "@/features/host-metrics/card-settings-context.js";
import { useHistoryRange } from "@/features/host-metrics/cards/use-history-range.js";
import { SmoothLineChart } from "./SmoothCharts";

/** The picked range of one percentage, for the CPU, memory and disk cards. */
export function HistoryChart({
  metric,
  label,
  color,
}: {
  metric: "cpu_percent" | "mem_percent" | "disk_percent";
  label: string;
  color: string;
}) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const { rows, loading } = useHistoryRange();
  if (loading) return <LoadingState compact label={t("common.loading")} />;
  if (!rows) return null;
  if (rows.length === 0)
    return (
      <div className="flex h-form-label items-center justify-center text-small text-fg-dim">
        {t("metricsHistory.noData")}
      </div>
    );
  return (
    <SmoothLineChart
      series={[
        { key: metric, label, color, data: rows.map((row) => row[metric]) },
      ]}
      timestamps={rows.map((row) => row.ts)}
      domain={[0, 100]}
      yFormatter={(value) => `${value.toFixed(0)}%`}
      height={chartHeight(settings, 160)}
    />
  );
}
