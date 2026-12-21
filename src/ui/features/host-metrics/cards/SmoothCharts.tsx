import { type ComponentProps } from "react";
import { Sparkline } from "@/components/charts";
import { LineChart } from "@/components/charts/LineChart";
import { useSettings, useTranslation } from "@/app-api";

export function useMetricsClock() {
  const { language } = useTranslation();
  const { values } = useSettings("user");
  const hourCycle =
    values.clockFormat === "12" ? ("h12" as const) : ("h23" as const);
  return { timeLocale: language?.replaceAll("_", "-"), hourCycle };
}

/** The kit sparkline. New points show at once; nothing moves. */
export function SmoothSparkline(props: ComponentProps<typeof Sparkline>) {
  return <Sparkline {...props} />;
}

/** The kit line chart with the user's clock. */
export function SmoothLineChart(props: ComponentProps<typeof LineChart>) {
  const clock = useMetricsClock();
  return <LineChart {...clock} {...props} />;
}
