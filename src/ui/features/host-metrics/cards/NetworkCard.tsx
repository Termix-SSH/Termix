import { SmoothLineChart as LineChart } from "./SmoothCharts";
import { NetworkPerformance } from "./PerformanceDetails";
import { useCardSettings, chartHeight } from "../card-settings";
import { MetricCard } from "@/components/metric-card";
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
import { useHistoryRange } from "./history-range";

import { kit } from "@/components/kit-looks";
function ifaceIcon(name: string) {
  if (/^(wl|wlan|wifi|ath)/.test(name))
    return <BroadcastIcon className="size-3 text-fg-dim" />;
  if (/^(eth|en|enp|eno|ens)/.test(name))
    return <PlugIcon className="size-3 text-fg-dim" />;
  if (/^(docker|br-|veth|virbr|vlan|bond|tun|tap|wg|lo)/.test(name))
    return <ContainerIcon className="size-3 text-fg-dim" />;
  return <GlobeIcon className="size-3 text-fg-dim" />;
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

function formatBytes(bps: number): string {
  if (bps >= 1024 * 1024) return `${(bps / 1024 / 1024).toFixed(1)} MB/s`;
  if (bps >= 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${Math.round(bps)} B/s`;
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
  const { range: activeTab, rows, loading } = useHistoryRange();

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

  return (
    <MetricCard
      title={t("hostMetrics.networkInterfaces")}
      icon={<GlobeIcon className="size-icon" />}
      scroll={activeTab === "live"}
    >
      {activeTab === "live" &&
        (interfaces.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-6 text-fg-dim">
            <CloudOfflineIcon className="size-6 opacity-40" />
            <span className="text-small">
              {t("hostMetrics.noInterfacesFound")}
            </span>
          </div>
        ) : (
          <div className={`flex flex-col ${kit.linesBetween}`}>
            {interfaces.map((iface, i) => (
              <div
                key={`${iface.name}-${i}`}
                className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {ifaceIcon(iface.name)}
                    <span
                      className={`size-2 rounded-pill ${iface.state === "UP" ? kit.accentFill : kit.hoverFill}`}
                    />
                    <span className="font-mono text-normal font-strong">
                      {iface.name}
                    </span>
                  </div>
                  <span
                    className={`rounded-pill px-2 text-small font-strong text-fg-dim ${kit.lineBox}`}
                  >
                    {iface.state}
                  </span>
                </div>
                <div className="flex justify-between font-mono text-small text-fg-dim">
                  {settings.showDetails !== false && (
                    <span className="truncate">{iface.ip}</span>
                  )}
                  {(iface.rxRateBps != null || iface.txRateBps != null) && (
                    <span className="shrink-0">
                      &#8595;{" "}
                      {iface.rxRateBps == null
                        ? "-"
                        : formatBytes(iface.rxRateBps)}{" "}
                      / &#8593;{" "}
                      {iface.txRateBps == null
                        ? "-"
                        : formatBytes(iface.txRateBps)}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        ))}
      {activeTab === "live" && (
        <NetworkPerformance metrics={metrics} hostId={hostId} />
      )}
      {activeTab !== "live" && (
        <>
          {loading && <LoadingState compact label={t("common.loading")} />}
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
              yFormatter={formatBytes}
              height={chartHeight(settings, 160)}
            />
          )}
        </>
      )}
    </MetricCard>
  );
}
