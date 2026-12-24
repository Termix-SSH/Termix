import type { HostMetricsCardSettings } from "@/types/host-metrics/host-metrics";
import { createContext, useContext } from "react";

export const CardSettingsContext = createContext<HostMetricsCardSettings>({});
export const useCardSettings = () => useContext(CardSettingsContext);
export function chartHeight(
  settings: HostMetricsCardSettings,
  regular: number,
) {
  return Math.round(
    regular *
      (settings.chartSize === "compact"
        ? 0.65
        : settings.chartSize === "large"
          ? 1.5
          : 1),
  );
}
