import { createContext, useContext } from "react";
import type { MetricsHistoryRow } from "@/features/host-metrics/host-metrics-api";

export type HistoryTab = "live" | "1h" | "6h" | "24h" | "7d";

export interface HistoryRange {
  range: HistoryTab;
  setRange: (range: HistoryTab) => void;
  rows: MetricsHistoryRow[] | null;
  loading: boolean;
  failed: boolean;
  /** Asks for the picked range again. */
  reload: () => void;
}

export const HistoryRangeContext = createContext<HistoryRange>({
  range: "live",
  setRange: () => {},
  rows: null,
  loading: false,
  failed: false,
  reload: () => {},
});

export function useHistoryRange(): HistoryRange {
  return useContext(HistoryRangeContext);
}
