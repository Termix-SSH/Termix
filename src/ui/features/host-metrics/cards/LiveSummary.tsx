/* eslint-disable react-refresh/only-export-components */
import { useRef, type ReactNode } from "react";
import { Sparkline } from "@/components/charts";
import { useTranslation } from "@/app-api";
import type { ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import type { MetricCardHistories } from "./index";
import { loadTextColor } from "../process-view";
import { liveDomain } from "./LiveUsage";

/**
 * A live card on a host's Overview: the number big, one line under it and a
 * small chart, straight in the card with no box of its own.
 */
export function LiveSummary({
  value,
  tone,
  caption,
  points,
  domain,
}: {
  value: ReactNode;
  tone?: string;
  caption?: ReactNode;
  points: Array<number | null>;
  domain?: [number, number];
}) {
  return (
    <div className="flex h-full min-h-0 flex-col gap-1 p-3">
      <span className={`text-title font-strong tabular-nums ${tone ?? ""}`}>
        {value}
      </span>
      <span className="truncate text-small text-fg-dim">{caption}</span>
      <Sparkline
        bare
        className="mt-auto"
        data={points}
        domain={domain}
        height={48}
        showLastDot={false}
        colorClassName={tone ?? "text-accent"}
      />
    </div>
  );
}

const percentText = (value: number | null | undefined) =>
  value == null ? "-" : `${Math.round(value)}%`;

function rateText(bps: number): string {
  if (bps >= 1024 * 1024) return `${(bps / 1024 / 1024).toFixed(1)} MB/s`;
  if (bps >= 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${Math.round(bps)} B/s`;
}

function bytesText(bytes: number): string {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit < 2 ? 0 : 1)} ${units[unit]}`;
}

const isLoopback = (name: string, type?: string | null) =>
  type === "loopback" || /^lo\d*$|^Loopback/i.test(name);

/** Total receive and send rate over the host's interfaces, loopback left out. */
export function networkRates(metrics: ServerMetrics | null) {
  const list = (metrics?.network?.interfaces ?? []).filter(
    (item) => !isLoopback(item.name, item.details?.type),
  );
  let rx: number | null = null;
  let tx: number | null = null;
  for (const item of list) {
    if (item.rxRateBps != null) rx = (rx ?? 0) + item.rxRateBps;
    if (item.txRateBps != null) tx = (tx ?? 0) + item.txRateBps;
  }
  const up = list.filter((item) => item.state.toUpperCase() === "UP").length;
  return { rx, tx, up };
}

const NETWORK_POINTS = 60;

function NetworkSummary({ metrics }: { metrics: ServerMetrics | null }) {
  const { t } = useTranslation();
  const { rx, tx, up } = networkRates(metrics);
  // Network rates have no shared history, so keep the last few here.
  const history = useRef<{ from: ServerMetrics | null; points: number[] }>({
    from: null,
    points: [],
  });
  if (metrics && history.current.from !== metrics && rx != null) {
    history.current = {
      from: metrics,
      points: [...history.current.points, rx + (tx ?? 0)].slice(
        -NETWORK_POINTS,
      ),
    };
  }
  return (
    <LiveSummary
      value={rx == null ? "-" : rateText(rx)}
      caption={[
        tx != null && t("hostMetrics.hostPage.upRate", { rate: rateText(tx) }),
        t("hostMetrics.hostPage.interfaces", { count: up }),
      ]
        .filter(Boolean)
        .join(" | ")}
      points={history.current.points}
    />
  );
}

/** The Overview form of a Host Metrics card, or null for cards with none. */
export function renderLiveSummary(
  cardId: string,
  metrics: ServerMetrics | null,
  histories: MetricCardHistories,
): ReactNode {
  switch (cardId) {
    case "cpu":
      return <CpuSummary metrics={metrics} points={histories.cpu} />;
    case "memory":
      return <MemorySummary metrics={metrics} points={histories.memory} />;
    case "swap":
      return <SwapSummary metrics={metrics} points={histories.swap ?? []} />;
    case "disk":
      return <DiskSummary metrics={metrics} points={histories.disk} />;
    case "network":
      return <NetworkSummary metrics={metrics} />;
    default:
      return null;
  }
}

interface SummaryProps {
  metrics: ServerMetrics | null;
  points: Array<number | null>;
}

function CpuSummary({ metrics, points }: SummaryProps) {
  const { t } = useTranslation();
  const percent = metrics?.cpu?.percent ?? null;
  const cores = metrics?.cpu?.cores;
  const load = metrics?.cpu?.load;
  return (
    <LiveSummary
      value={percentText(percent)}
      tone={loadTextColor(percent)}
      caption={[
        cores != null && t("hostMetrics.cpuCores", { count: cores }),
        load && t("hostMetrics.hostPage.load", { load: load.join(" ") }),
      ]
        .filter(Boolean)
        .join(" | ")}
      points={points}
      domain={liveDomain(points)}
    />
  );
}

function MemorySummary({ metrics, points }: SummaryProps) {
  const { t } = useTranslation();
  const memory = metrics?.memory;
  const percent = memory?.percent ?? null;
  return (
    <LiveSummary
      value={percentText(percent)}
      tone={loadTextColor(percent)}
      caption={
        memory?.usedGiB != null && memory.totalGiB != null
          ? t("hostMetrics.hostPage.ofTotal", {
              used: `${memory.usedGiB.toFixed(1)} GiB`,
              total: `${memory.totalGiB.toFixed(1)} GiB`,
            })
          : undefined
      }
      points={points}
      domain={[0, 100]}
    />
  );
}

function SwapSummary({ metrics, points }: SummaryProps) {
  const { t } = useTranslation();
  const swap = metrics?.swap;
  if (swap && swap.totalBytes === 0) {
    return (
      <LiveSummary value="-" caption={t("hostMetrics.swapNone")} points={[]} />
    );
  }
  return (
    <LiveSummary
      value={percentText(swap?.percent)}
      tone={loadTextColor(swap?.percent ?? null)}
      caption={
        swap
          ? t("hostMetrics.hostPage.ofTotal", {
              used: bytesText(swap.usedBytes),
              total: bytesText(swap.totalBytes),
            })
          : undefined
      }
      points={points}
      domain={[0, 100]}
    />
  );
}

function DiskSummary({ metrics, points }: SummaryProps) {
  const { t } = useTranslation();
  const disk = metrics?.disk;
  const percent = disk?.percent ?? null;
  return (
    <LiveSummary
      value={percentText(percent)}
      tone={loadTextColor(percent)}
      caption={
        disk?.usedHuman && disk.totalHuman
          ? t("hostMetrics.hostPage.onMount", {
              used: disk.usedHuman,
              total: disk.totalHuman,
              mount: disk.mount ?? "/",
            })
          : undefined
      }
      points={points}
      domain={[0, 100]}
    />
  );
}
