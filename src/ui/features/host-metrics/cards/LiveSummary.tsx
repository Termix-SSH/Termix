import { formatBytes, formatRate } from "@/lib/format";
import { useRef, type ReactNode } from "react";
import { Sparkline } from "@/components/charts";
import { useTranslation } from "@/app-api";
import type { ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { loadTextColor } from "../process-view";
import { liveDomain } from "@/features/host-metrics/cards/live-domain.js";
import { networkRates } from "@/features/host-metrics/cards/summary-render.js";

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
        colorClassName={tone ?? "text-link"}
      />
    </div>
  );
}

const percentText = (value: number | null | undefined) =>
  value == null ? "-" : `${Math.round(value)}%`;

const NETWORK_POINTS = 60;

export function NetworkSummary({ metrics }: { metrics: ServerMetrics | null }) {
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
      value={rx == null ? "-" : formatRate(rx)}
      caption={[
        tx != null &&
          t("hostMetrics.hostPage.upRate", { rate: formatRate(tx) }),
        t("hostMetrics.hostPage.interfaces", { count: up }),
      ]
        .filter(Boolean)
        .join(" | ")}
      points={history.current.points}
    />
  );
}

interface SummaryProps {
  metrics: ServerMetrics | null;
  points: Array<number | null>;
}

export function CpuSummary({ metrics, points }: SummaryProps) {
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

export function MemorySummary({ metrics, points }: SummaryProps) {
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

export function SwapSummary({ metrics, points }: SummaryProps) {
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
              used: formatBytes(swap.usedBytes, { iec: true, digits: 1 }),
              total: formatBytes(swap.totalBytes, { iec: true, digits: 1 }),
            })
          : undefined
      }
      points={points}
      domain={[0, 100]}
    />
  );
}

export function DiskSummary({ metrics, points }: SummaryProps) {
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
