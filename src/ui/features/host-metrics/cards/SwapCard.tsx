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

/** Swap now, or why there is no figure for it. */
function SwapNow({
  metrics,
  history,
  timestamps,
}: {
  metrics: ServerMetrics | null;
  history: Array<number | null>;
  timestamps: string[];
}) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const swap = metrics?.swap;
  if (!swap && metrics?.unavailable?.swap)
    return <CardNoteLine note={metrics.unavailable.swap} />;
  if (!swap || swap.totalBytes === 0)
    return (
      <p role="status" className="text-small text-fg-dim">
        {t(swap ? "hostMetrics.swapNone" : "hostMetrics.swapUnavailable")}
      </p>
    );
  const bytes = (value: number) => formatBytes(value, { iec: true, digits: 2 });
  return (
    <LiveUsage
      percent={swap.percent}
      label={t("hostMetrics.swapUsage")}
      stats={
        settings.showDetails === false
          ? []
          : [
              {
                caption: t("hostMetrics.swapUsed"),
                value: bytes(swap.usedBytes),
              },
              {
                caption: t("hostMetrics.swapTotal"),
                value: bytes(swap.totalBytes),
              },
              { caption: t("hostMetrics.free"), value: bytes(swap.freeBytes) },
            ]
      }
      color="var(--tmx-error)"
      points={history}
      timestamps={timestamps}
      chartHeight={chartHeight(settings, 110)}
    />
  );
}

/** Swap over the picked range. */
function SwapHistory() {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const { rows, loading, failed } = useHistoryRange();
  const hasHistory = rows?.some((row) => row.swap_percent != null);
  return (
    <div className="flex flex-col gap-3">
      {loading && <LoadingState compact label={t("common.loading")} />}
      {failed && (
        <p role="alert" className="text-small text-error">
          {t("hostMetrics.swapHistoryFailed")}
        </p>
      )}
      {!loading && !failed && rows !== null && !hasHistory && (
        <p className="text-small text-fg-dim">{t("metricsHistory.noData")}</p>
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
  );
}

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
  const { range: activeTab } = useHistoryRange();
  return (
    <Card
      actions={<ChartMenu hostId={hostId} metric="swap" />}
      title={t("hostMetrics.swapUsage")}
      icon={<ArrowSwitchIcon className="size-icon" />}
      maxBodyHeight={activeTab === "live" ? 360 : undefined}
    >
      {activeTab === "live" ? (
        <SwapNow metrics={metrics} history={history} timestamps={timestamps} />
      ) : (
        <SwapHistory />
      )}
    </Card>
  );
}
