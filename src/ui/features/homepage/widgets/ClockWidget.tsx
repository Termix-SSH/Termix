import { useState } from "react";
import { ClockIcon } from "@/components/icons";
import { registerWidget } from "./WidgetRegistry";
import {
  GRID_SIZE,
  type ClockConfig,
  type WidgetComponentProps,
} from "../types.js";

import { usePageVisibleInterval } from "@/hooks/use-page-visible-interval";
import { isValidTimezone } from "../clock-timezone";
import { WidgetTitle } from "@/components/widget-title";
import { formatDate, formatTime } from "@/lib/format";

function ClockWidget({ widget, config }: WidgetComponentProps<ClockConfig>) {
  const { showSeconds, format } = config;
  // Configs saved before the edit dialog validated timezones can still hold an
  // unusable one (e.g. "America/New York"), which makes toLocaleTimeString throw.
  const timezone =
    config.timezone && isValidTimezone(config.timezone)
      ? config.timezone
      : undefined;
  const [now, setNow] = useState(new Date());

  // Minute-level is enough without seconds; pause when the tab is backgrounded.
  usePageVisibleInterval(
    () => setNow(new Date()),
    showSeconds ? 1_000 : 30_000,
  );

  const timeStr = formatTime(now, {
    seconds: showSeconds,
    hour: format === "12h" ? "12" : "24",
    timeZone: timezone,
  });
  const dateStr = formatDate(now, {
    weekday: "long",
    month: "short",
    year: false,
    timeZone: timezone,
  });

  return (
    <div className="flex flex-col w-full h-full overflow-hidden select-none">
      <WidgetTitle title={widget.title} icon={<ClockIcon size={12} />} />
      <div className="flex flex-col items-center justify-center flex-1 gap-1 p-3 overflow-auto">
        <span className="text-title font-strong tabular-nums text-link">
          {timeStr}
        </span>
        <span className="text-small text-fg-dim">{dateStr}</span>
        {timezone && <span className="text-small text-fg-dim">{timezone}</span>}
      </div>
    </div>
  );
}

registerWidget<ClockConfig>({
  id: "clock",
  name: "Clock",
  description: "A live clock with configurable timezone",
  category: "info",
  icon: <ClockIcon size={16} />,
  defaultConfig: { showSeconds: true, format: "24h" },
  defaultSize: { w: GRID_SIZE * 8, h: GRID_SIZE * 5 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: ClockWidget,
});

export { ClockWidget };
