import { ServerIcon } from "@/components/icons";
import { useTranslation, useHost, useHostStatus } from "@/app-api";

import { DataSlot } from "@/components/data-view/DataSlot";
import { WidgetTitle } from "@/lib/widget-title";
import { registerWidget } from "./WidgetRegistry";
import type {
  HostStatusConfig,
  HostMetricKey,
  WidgetComponentProps,
} from "../types.js";
import { GRID_SIZE } from "../types.js";

function getAccentColor(): string {
  return (
    getComputedStyle(document.documentElement)
      .getPropertyValue("--accent-brand")
      .trim() || "#f59145"
  );
}

const DEFAULT_METRICS: HostMetricKey[] = ["cpu", "memory"];

function migrateConfig(config: HostStatusConfig): HostMetricKey[] {
  if (config.shownMetrics?.length) return config.shownMetrics;
  if (config.showMetrics === false) return [];
  const metrics: HostMetricKey[] = ["cpu", "memory"];
  if (config.showDisk) metrics.push("disk");
  return metrics;
}

export function HostStatusWidget({
  widget,
  config,
}: WidgetComponentProps<HostStatusConfig>) {
  const { t } = useTranslation();
  const shownMetrics = migrateConfig(config);
  const { hostId } = config;
  const host = useHost(hostId || undefined);
  const statusInfo = useHostStatus(hostId || undefined);

  const needsMetrics = shownMetrics.length > 0;

  if (!hostId) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-fg-dim">
        {t("homepage.noHostSelected")}
      </div>
    );
  }

  const status = statusInfo?.status;
  const online = status === "online";
  const known = online || status === "offline";

  const onlineColor = !known
    ? "#6b7280"
    : online
      ? getAccentColor()
      : "#ef4444";
  const onlineLabel = !known
    ? t("common.unknown")
    : online
      ? t("common.online")
      : t("common.offline");

  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle title={widget.title} icon={<ServerIcon size={12} />} />
      <div
        className={`flex flex-col gap-2 p-3 flex-1 overflow-auto ${!needsMetrics ? "justify-center" : ""}`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <ServerIcon size={16} className="text-fg-dim shrink-0" />
          <span className="text-small font-strong text-fg truncate flex-1">
            {host?.name ?? `Host #${hostId}`}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            <span
              className="w-2 h-2 shrink-0 rounded-pill"
              style={{ background: onlineColor }}
            />
            <span
              className="text-small font-strong"
              style={{ color: onlineColor }}
            >
              {onlineLabel}
            </span>
          </span>
        </div>

        {/* Plugins such as host metrics fill in the live numbers. */}
        {needsMetrics && (
          <DataSlot
            slotId="homepage.hostMetrics"
            rowKey={hostId}
            context={{ hostId, shownMetrics, online }}
            layout="stack"
          />
        )}
      </div>
    </div>
  );
}

registerWidget<HostStatusConfig>({
  id: "host_status",
  name: "Host Status",
  description: "Shows live status and metrics for an SSH host",
  category: "system",
  icon: <ServerIcon size={16} />,
  defaultConfig: { hostId: 0, shownMetrics: DEFAULT_METRICS },
  defaultSize: { w: GRID_SIZE * 9, h: GRID_SIZE * 6 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: HostStatusWidget,
});
