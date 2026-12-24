import { useState, useEffect } from "react";
import type { HistoryPoint } from "@/features/host-metrics/cards/PerformanceDetails";
import { formatBytes, formatNumber, splitDuration } from "@/lib/format";

export function appendPerformanceHistory(
  history: HistoryPoint[],
  point: HistoryPoint,
): HistoryPoint[] {
  return [...history, point].slice(-60);
}

/** Host-keyed from the first render, not just after effect cleanup. Missing samples stay gaps. */
export function usePerformanceHistory(
  hostId: number | null,
  values: Record<string, number | null>,
  stamp?: string,
) {
  const signature = JSON.stringify(values);
  const [state, setState] = useState<{
    hostId: number | null;
    points: HistoryPoint[];
  }>({ hostId, points: [] });
  useEffect(() => {
    if (hostId == null || !stamp) return;
    const point = {
      ts: new Date().toISOString(),
      values: JSON.parse(signature),
    };
    setState((previous) => ({
      hostId,
      points: appendPerformanceHistory(
        previous.hostId === hostId ? previous.points : [],
        point,
      ),
    }));
  }, [hostId, stamp, signature]);
  return state.hostId === hostId ? state.points : [];
}

export function formatPerformanceValue(
  key: string,
  value: unknown,
  unavailable: string,
): string {
  if (value == null || (Array.isArray(value) && !value.length))
    return unavailable;
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return unavailable;
    if (byteKeys.has(key)) {
      return formatBytes(value, {
        iec: true,
        digits: value >= 1024 ** 3 ? 2 : 1,
      });
    }
    if (key.endsWith("GHz")) return `${value.toFixed(2)} GHz`;
    if (key.endsWith("Bps")) return `${(value / 1024).toFixed(1)} KiB/s`;
    if (key === "activePercent") return `${value.toFixed(1)}%`;
    if (key === "latencyMs") return `${value.toFixed(2)} ms`;
    if (key === "linkMbps") return `${formatNumber(value)} Mbps`;
    if (key === "speedMHz") return `${value} MHz`;
    if (key === "uptimeSeconds") {
      const { days, hours, minutes } = splitDuration(value);
      return `${days}d ${hours}h ${minutes}m`;
    }
  }
  return String(value);
}

export const byteKeys = new Set([
  "l1Bytes",
  "l2Bytes",
  "l3Bytes",
  "availableBytes",
  "compressedBytes",
  "committedBytes",
  "commitLimitBytes",
  "cachedBytes",
  "pagedPoolBytes",
  "nonpagedPoolBytes",
  "reclaimableSlabBytes",
  "unreclaimableSlabBytes",
  "wiredBytes",
  "installedBytes",
  "hardwareReservedBytes",
  "capacityBytes",
  "formattedBytes",
]);
