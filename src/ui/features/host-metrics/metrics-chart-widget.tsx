import { GraphIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import { type MetricsChartConfig } from "../../../types/host-metrics/homepage.js";
import { GRID_SIZE, type WidgetDefinition } from "@/registry/homepage-widget";

const MetricsChartWidget = lazyPart(() =>
  import("./MetricsChartWidget").then((m) => m.MetricsChartWidget),
);
const MetricsChartEditForm = lazyPart(() =>
  import("./MetricsChartEditForm").then((m) => m.MetricsChartEditForm),
);

/** Registered by the plugin while it runs. */
export const metricsChartWidget: WidgetDefinition<MetricsChartConfig> = {
  id: "metrics_chart",
  name: "Metrics Chart",
  description: "Historical CPU, memory, disk, or network chart for a host",
  category: "monitoring",
  icon: <GraphIcon size={16} />,
  defaultConfig: {
    hostId: 0,
    metric: "cpu",
    range: "1h",
    showCurrentValue: true,
  },
  defaultSize: { w: GRID_SIZE * 12, h: GRID_SIZE * 6 },
  minSize: { w: GRID_SIZE * 6, h: GRID_SIZE * 4 },
  components: { view: MetricsChartWidget, editForm: MetricsChartEditForm },
};
