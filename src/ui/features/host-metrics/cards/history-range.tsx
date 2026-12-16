import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { type MetricsHistoryRow, useHostMetricsApi } from "../host-metrics-api";

export type HistoryTab = "live" | "1h" | "6h" | "24h" | "7d";

const TABS: HistoryTab[] = ["live", "1h", "6h", "24h", "7d"];
const STORE_KEY = "hostMetrics.range";

interface HistoryRange {
  range: HistoryTab;
  setRange: (range: HistoryTab) => void;
  rows: MetricsHistoryRow[] | null;
  loading: boolean;
  failed: boolean;
}

const HistoryRangeContext = createContext<HistoryRange>({
  range: "live",
  setRange: () => {},
  rows: null,
  loading: false,
  failed: false,
});

function readRange(): HistoryTab {
  try {
    const saved = localStorage.getItem(STORE_KEY) as HistoryTab | null;
    return saved && TABS.includes(saved) ? saved : "live";
  } catch {
    return "live";
  }
}

/**
 * One time range for every chart on the page, and one history request for
 * it, so changing the range never asks the server once per card.
 */
export function HistoryRangeProvider({
  hostId,
  children,
}: {
  hostId: number | null;
  children: ReactNode;
}) {
  const { getMetricsHistory } = useHostMetricsApi();
  const [range, setRangeState] = useState<HistoryTab>(readRange);
  const [result, setResult] = useState<{
    key: string;
    rows: MetricsHistoryRow[] | null;
    failed: boolean;
  } | null>(null);
  const key = `${hostId}|${range}`;

  useEffect(() => {
    if (range === "live" || hostId == null) return;
    let cancelled = false;
    getMetricsHistory(hostId, { range })
      .then((res) => {
        if (!cancelled) setResult({ key, rows: res.rows, failed: false });
      })
      .catch(() => {
        if (!cancelled) setResult({ key, rows: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
    // key covers hostId and range.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, getMetricsHistory]);

  const current = result?.key === key ? result : null;
  const setRange = (next: HistoryTab) => {
    setRangeState(next);
    try {
      localStorage.setItem(STORE_KEY, next);
    } catch {
      /* ignore */
    }
  };
  return (
    <HistoryRangeContext.Provider
      value={{
        range: hostId == null ? "live" : range,
        setRange,
        rows: current?.rows ?? null,
        loading: range !== "live" && hostId != null && !current,
        failed: current?.failed ?? false,
      }}
    >
      {children}
    </HistoryRangeContext.Provider>
  );
}

export function useHistoryRange(): HistoryRange {
  return useContext(HistoryRangeContext);
}

/** The range buttons, for the page's action row. */
export function HistoryRangeTabs() {
  const { t } = useTranslation();
  const { range, setRange } = useHistoryRange();
  return (
    <div
      role="group"
      aria-label={t("hostMetrics.timeRange")}
      className="flex items-center gap-1"
    >
      {TABS.map((tab) => (
        <Button
          key={tab}
          variant="ghost"
          aria-pressed={range === tab}
          onClick={() => setRange(tab)}
        >
          {tab === "live" ? t("hostMetrics.tabLive") : tab}
        </Button>
      ))}
    </div>
  );
}
