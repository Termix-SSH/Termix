import { type ComponentProps } from "react";
import { Sparkline } from "@/components/charts";
import { LineChart } from "@/components/charts/LineChart";

/** The kit sparkline. New points show at once; nothing moves. */
export function SmoothSparkline(props: ComponentProps<typeof Sparkline>) {
  return <Sparkline {...props} />;
}

/** The kit line chart. */
export function SmoothLineChart(props: ComponentProps<typeof LineChart>) {
  return <LineChart {...props} />;
}
