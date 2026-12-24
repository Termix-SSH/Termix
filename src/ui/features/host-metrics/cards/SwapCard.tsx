import { formatBytes } from "@/lib/format";
import { ArrowSwitchIcon } from "@/components/icons";
import { Card } from "@/components/card";
import { LoadingState } from "@/components/loading-state";
import { useTranslation } from "@/app-api";
import type { ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { chartHeight } from "@/features/host-metrics/card-settings-context.js";
import { useCardSettings } from "@/features/host-metrics/card-settings-context.js";
import { CardNoteLine } from "./CardNoteLine";
import { SmoothLineChart as LineChart } from "./SmoothCharts";
import { useHistoryRange } from "@/features/host-metrics/cards/use-history-range.js";
import { LiveUsage } from "./LiveUsage";
import { ChartMenu } from "../compare/ChartMenu";

export function SwapCard({
  metrics,
  history,
  timestamps = [],
  hostId,
}: {
  metrics: ServerMetrics | null;
  history: Array<number | null>;
  timestamps?: string[];
  hostId: number | null;
}) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const { range: activeTab, rows, loading, failed } = useHistoryRange();

  const swap = metrics?.swap;
  const hasHistory = rows?.some((row) => row.swap_percent != null);
  return (
    <Card
      actions={<ChartMenu hostId={hostId} metric="swap" />}
      title={t("hostMetrics.swapUsage")}
      icon={<ArrowSwitchIcon className="size-icon" />}
      maxBodyHeight={activeTab === "live" ? 360 : undefined}
    >
      {activeTab === "live" ? (
        swap == null && metrics?.unavailable?.swap ? (
          <CardNoteLine note={metrics.unavailable.swap} />
        ) : swap == null ? (
          <p role="status" className="text-small text-fg-dim">
            {t("hostMetrics.swapUnavailable")}
          </p>
        ) : swap.totalBytes === 0 ? (
          <p role="status" className="text-small text-fg-dim">
            {t("hostMetrics.swapNone")}
          </p>
        ) : (
          <LiveUsage
            percent={swap.percent}
            label={t("hostMetrics.swapUsage")}
            stats={
              settings.showDetails === false
                ? []
                : [
                    {
                      caption: t("hostMetrics.swapUsed"),
                      value: formatBytes(swap.usedBytes, {
                        iec: true,
                        digits: 2,
                      }),
                    },
                    {
                      caption: t("hostMetrics.swapTotal"),
                      value: formatBytes(swap.totalBytes, {
                        iec: true,
                        digits: 2,
                      }),
                    },
                    {
                      caption: t("hostMetrics.free"),
                      value: formatBytes(swap.freeBytes, {
                        iec: true,
                        digits: 2,
                      }),
                    },
                  ]
            }
            color="var(--tmx-error)"
            points={history}
            timestamps={timestamps}
            chartHeight={chartHeight(settings, 110)}
          />
        )
      ) : (
        <div className="flex flex-col gap-3">
          {loading && <LoadingState compact label={t("common.loading")} />}
          {failed && (
            <p role="alert" className="text-small text-error">
              {t("hostMetrics.swapHistoryFailed")}
            </p>
          )}
          {!loading && !failed && rows !== null && !hasHistory && (
            <p className="text-small text-fg-dim">
              {t("metricsHistory.noData")}
            </p>
          )}
          {!loading && !failed && hasHistory && (
            <LineChart
              series={[
                {
                  key: "swap",
                  label: t("hostMetrics.swapUsage"),
                  color: "var(--tmx-error)",
                  data: rows?.map((row) => row.swap_percent ?? null) ?? [],
                },
              ]}
              timestamps={rows?.map((row) => row.ts) ?? []}
              domain={[0, 100]}
              yFormatter={(value) => `${value.toFixed(0)}%`}
              height={chartHeight(settings, 160)}
            />
          )}
        </div>
      )}
    </Card>
  );
}
