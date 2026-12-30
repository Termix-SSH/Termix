import { formatRate } from "@/lib/format";
import { SmoothLineChart as LineChart } from "./SmoothCharts";
import { NetworkPerformance } from "./PerformanceDetails";
import { chartHeight } from "@/features/host-metrics/card-settings-context.js";
import { useCardSettings } from "@/features/host-metrics/card-settings-context.js";
import { Card } from "@/components/card";
import { List, ListRow } from "@/components/list";
import { cn } from "@/lib/utils";
import { type LineChartSeries } from "@/components/charts/LineChart";
import { LoadingState } from "@/components/loading-state";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import {
  BroadcastIcon,
  CloudOfflineIcon,
  ContainerIcon,
  GlobeIcon,
  PlugIcon,
} from "@/components/icons";
import { useTranslation } from "@/app-api";
import { type MetricsHistoryRow } from "../host-metrics-api";
import { useHistoryRange } from "@/features/host-metrics/cards/use-history-range.js";
import { ChartMenu } from "../compare/ChartMenu";
import { HistoryFailed } from "./HistoryChart";

function ifaceIcon(name: string) {
  if (/^(wl|wlan|wifi|ath)/.test(name)) return <BroadcastIcon />;
  if (/^(eth|en|enp|eno|ens)/.test(name)) return <PlugIcon />;
  if (/^(docker|br-|veth|virbr|vlan|bond|tun|tap|wg|lo)/.test(name))
    return <ContainerIcon />;
  return <GlobeIcon />;
}

function computeNetRates(rows: MetricsHistoryRow[]): {
  rxRates: Array<number | null>;
  txRates: Array<number | null>;
} {
  const rxRates: Array<number | null> = [];
  const txRates: Array<number | null> = [];
  for (let i = 0; i < rows.length; i++) {
    if (i === 0) {
      rxRates.push(null);
      txRates.push(null);
      continue;
    }
    const prev = rows[i - 1];
    const curr = rows[i];
    const dtSec =
      (new Date(curr.ts).getTime() - new Date(prev.ts).getTime()) / 1000;
    if (
      dtSec < 0.5 ||
      prev.net_rx_bytes == null ||
      curr.net_rx_bytes == null ||
      prev.net_tx_bytes == null ||
      curr.net_tx_bytes == null
    ) {
      rxRates.push(null);
      txRates.push(null);
      continue;
    }
    const rxDelta = curr.net_rx_bytes - prev.net_rx_bytes;
    const txDelta = curr.net_tx_bytes - prev.net_tx_bytes;
    rxRates.push(rxDelta < 0 ? null : rxDelta / dtSec);
    txRates.push(txDelta < 0 ? null : txDelta / dtSec);
  }
  return { rxRates, txRates };
}

export function NetworkCard({
  metrics,
  hostId,
}: {
  metrics: ServerMetrics | null;
  hostId: number | null;
}) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const {
    range: activeTab,
    rows,
    loading,
    failed,
  } = useHistoryRange();

  const interfaces = (metrics?.network?.interfaces ?? []).filter(
    (i) =>
      settings.showLoopback === true ||
      !(i.details?.type === "loopback" || /^lo\d*$|^Loopback/i.test(i.name)),
  );

  const { rxRates, txRates } = rows
    ? computeNetRates(rows)
    : { rxRates: [], txRates: [] };
  const netMax = Math.max(
    rxRates.reduce<number>((m, v) => (v != null && v > m ? v : m), 0),
    txRates.reduce<number>((m, v) => (v != null && v > m ? v : m), 0),
    1024,
  );
  const timestamps = rows?.map((r) => r.ts) ?? [];
  const hasNetData = rxRates.some((v) => v !== null);

  const rxSeries: LineChartSeries = {
    key: "rx",
    label: t("metricsHistory.download"),
    color: "var(--tmx-ok)",
    data: rxRates,
  };
  const txSeries: LineChartSeries = {
    key: "tx",
    label: t("metricsHistory.upload"),
    color: "var(--tmx-link)",
    data: txRates,
  };

  const rates = (iface: (typeof interfaces)[number]) =>
    iface.rxRateBps == null && iface.txRateBps == null
      ? null
      : `\u2193 ${iface.rxRateBps == null ? "-" : formatRate(iface.rxRateBps)}  \u2191 ${iface.txRateBps == null ? "-" : formatRate(iface.txRateBps)}`;

  return (
    <Card
      actions={<ChartMenu hostId={hostId} metric="net_rx" />}
      title={t("hostMetrics.networkInterfaces")}
      icon={<GlobeIcon className="size-icon" />}
      maxBodyHeight={activeTab === "live" ? 360 : undefined}
      flush
    >
      {activeTab === "live" &&
        (interfaces.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 p-6 text-fg-dim">
            <CloudOfflineIcon className="size-6" />
            <span className="text-normal">
              {t("hostMetrics.noInterfacesFound")}
            </span>
          </div>
        ) : (
          <List label={t("hostMetrics.networkInterfaces")}>
            {interfaces.map((iface, i) => (
              <ListRow
                key={`${iface.name}-${i}`}
                icon={ifaceIcon(iface.name)}
                title={
                  <span
                    className={cn(
                      "font-mono",
                      iface.state !== "UP" && "text-dim",
                    )}
                    title={iface.state}
                  >
                    {iface.name}
                  </span>
                }
                detail={
                  settings.showDetails !== false && iface.ip ? (
                    <span className="font-mono" title={iface.ip}>
                      {iface.ip}
                    </span>
                  ) : undefined
                }
                end={
                  rates(iface) && (
                    <span className="font-mono text-small text-fg-dim tabular-nums">
                      {rates(iface)}
                    </span>
                  )
                }
              />
            ))}
          </List>
        ))}
      {activeTab === "live" && (
        <div className="p-3">
          <NetworkPerformance metrics={metrics} hostId={hostId} />
        </div>
      )}
      {activeTab !== "live" && (
        <div className="p-3">
          {loading && <LoadingState compact label={t("common.loading")} />}
          {failed && <HistoryFailed />}
          {!loading && rows !== null && !hasNetData && (
            <div className="flex h-form-label items-center justify-center text-small text-fg-dim">
              {t("metricsHistory.noData")}
            </div>
          )}
          {!loading && hasNetData && (
            <LineChart
              series={[rxSeries, txSeries]}
              timestamps={timestamps}
              domain={[0, netMax]}
              yFormatter={formatRate}
              height={chartHeight(settings, 160)}
            />
          )}
        </div>
      )}
    </Card>
  );
}
