import { ZapIcon } from "@/components/icons";
import {
  useTranslation,
  useHostActions,
  useHostStatus,
  useHosts,
  useTabs,
} from "@/app-api";

import { registerWidget } from "./WidgetRegistry";
import type {
  QuickConnectConfig,
  QuickConnectType,
  WidgetComponentProps,
} from "../types.js";
import { GRID_SIZE } from "../types.js";

import { quickConnectTargets } from "../quick-connect-targets.js";
import { WidgetTitle } from "@/components/widget-title";
import { StatusDot } from "@/components/status";
import { LoadingState } from "@/components/loading-state";

import { kit } from "@/components/kit-looks";
function HostDot({ hostId }: { hostId: number }) {
  const status = useHostStatus(hostId);
  return <StatusDot state={status?.status} className="size-2" />;
}

function QuickConnectWidget({
  widget,
  config,
}: WidgetComponentProps<QuickConnectConfig>) {
  const { t } = useTranslation();
  const { hosts: allHosts, loaded } = useHosts();
  const tabs = useTabs();
  const targets = quickConnectTargets(useHostActions());

  const hosts =
    config.hostIds.length > 0
      ? allHosts.filter((h) => config.hostIds.includes(Number(h.id)))
      : allHosts;

  // An empty list means the first tools plugins offer, in their order.
  const types =
    config.connectionTypes.length > 0
      ? config.connectionTypes
      : (targets
          .slice(0, 2)
          .map((target) => target.type) as QuickConnectType[]);

  if (!loaded) {
    return <LoadingState compact label={t("common.loading")} />;
  }

  if (hosts.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-full gap-2 text-fg-dim">
        <ZapIcon size={16} />
        <span className="text-small">{t("homepage.noHosts")}</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle title={widget.title} icon={<ZapIcon size={12} />} />
      <div className="flex-1 overflow-y-auto p-2 flex flex-col gap-1">
        {hosts.map((host) => {
          const availableTypes = types.flatMap((type) => {
            const target = targets.find((item) => item.type === type);
            return target && target.enabled(host) ? [target] : [];
          });
          if (availableTypes.length === 0) return null;
          return (
            <div
              key={String(host.id)}
              className={`flex items-center gap-2 py-1 last:border-0 ${kit.lineBottom} ${config.layout === "grid" ? "flex-col items-start" : ""}`}
            >
              <div className="flex items-center gap-1 flex-1 min-w-0">
                {config.showStatus && <HostDot hostId={Number(host.id)} />}
                <span className="text-small font-strong text-fg truncate">
                  {host.name || host.ip}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0 flex-wrap">
                {availableTypes.map((target) => (
                  <button
                    key={target.type}
                    title={t(target.labelKey, target.type)}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      tabs.connectHost(host, target.type);
                    }}
                    className={`p-1 text-fg-dim hover:text-link ${kit.hoverSelected} ${kit.hoverPicked}`}
                  >
                    <target.icon size={12} />
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

registerWidget<QuickConnectConfig>({
  id: "quick_connect",
  name: "Quick Connect",
  description:
    "Launch terminal, files, docker, tunnels, and more for your hosts",
  category: "system",
  icon: <ZapIcon size={16} />,
  defaultConfig: {
    hostIds: [],
    connectionTypes: [],
    showStatus: true,
    layout: "list",
  },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: QuickConnectWidget,
});
