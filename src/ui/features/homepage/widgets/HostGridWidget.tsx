import { AppsIcon } from "@/components/icons";
import {
  useTranslation,
  useHostStatus,
  useHosts,
  type PluginHostRecord,
} from "@/app-api";

import { registerWidget } from "./WidgetRegistry";
import type { HostGridConfig, WidgetComponentProps } from "../types.js";
import { GRID_SIZE } from "../types.js";
import { WidgetTitle } from "@/components/widget-title";
import { StatusDot } from "@/components/status";
import { LoadingState } from "@/components/loading-state";

import { kit } from "@/components/kit-looks";
function HostDot({ status }: { status: string }) {
  return <StatusDot state={status} className="size-2" />;
}

function HostGridRow({
  host,
  showIp,
}: {
  host: PluginHostRecord;
  showIp: boolean;
}) {
  const status = useHostStatus(Number(host.id));
  return (
    <div
      className={`flex items-center gap-1 p-1 overflow-hidden rounded-control ${kit.hoverFill} ${kit.lineBox}`}
    >
      <HostDot status={status?.status ?? "unknown"} />
      <div className="flex flex-col min-w-0">
        <span className="text-small font-strong text-fg truncate">
          {host.name}
        </span>
        {showIp && (
          <span className="text-small text-fg-dim truncate">{host.ip}</span>
        )}
      </div>
    </div>
  );
}

function HostGridWidget({
  widget,
  config,
}: WidgetComponentProps<HostGridConfig>) {
  const { t } = useTranslation();
  const { hostIds, showIp, columns } = config;
  const { hosts: allHosts, loaded } = useHosts();
  const hosts =
    hostIds.length > 0
      ? allHosts.filter((h) => hostIds.includes(Number(h.id)))
      : allHosts;

  if (!loaded) {
    return <LoadingState compact label={t("common.loading")} />;
  }

  if (hosts.length === 0) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-fg-dim">
        {t("homepage.noHosts")}
      </div>
    );
  }

  const gridCols =
    columns === 2
      ? "grid-cols-2"
      : columns === 3
        ? "grid-cols-3"
        : "grid-cols-4";

  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle title={widget.title} icon={<AppsIcon size={12} />} />
      <div
        className={`grid ${gridCols} auto-rows-max gap-1 p-2 flex-1 min-h-0 content-start overflow-auto`}
      >
        {hosts.map((host) => (
          <HostGridRow key={String(host.id)} host={host} showIp={showIp} />
        ))}
      </div>
    </div>
  );
}

registerWidget<HostGridConfig>({
  id: "host_grid",
  name: "Host Grid",
  description: "Live status overview grid for all your SSH hosts",
  category: "monitoring",
  icon: <AppsIcon size={16} />,
  defaultConfig: { hostIds: [], showIp: false, columns: 3 },
  defaultSize: { w: GRID_SIZE * 12, h: GRID_SIZE * 8 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: HostGridWidget,
});
