import { timeAgo } from "@/lib/format";
import { useEffect, useState } from "react";
import { PulseIcon } from "@/components/icons";
import { useTranslation, activityTarget } from "@/app-api";

import { WidgetTitle } from "@/components/widget-title";
import {
  getRecentActivity,
  type RecentActivityItem,
} from "@/api/dashboard-api";
import { runVisibleInterval } from "@/lib/visible-interval";
import { LoadingState } from "@/components/loading-state";
import { registerWidget } from "./WidgetRegistry";
import type {
  RecentActivityConfig,
  ActivityType,
  WidgetComponentProps,
} from "../types.js";
import { GRID_SIZE } from "../types.js";

import { kit } from "@/components/kit-looks";
function ActivityIcon({ type }: { type: string }) {
  const Icon = activityTarget(type)?.icon ?? PulseIcon;
  return <Icon className="size-3 shrink-0 text-accent" />;
}

function RecentActivityWidget({
  widget,
  config,
}: WidgetComponentProps<RecentActivityConfig>) {
  const { t, language } = useTranslation();
  const { maxItems, filterTypes, showTimestamp } = config;
  const [items, setItems] = useState<RecentActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const typesKey = filterTypes.join(",");

  useEffect(() => {
    const types = typesKey ? typesKey.split(",") : [];
    const fetchData = async () => {
      try {
        const data = await getRecentActivity(maxItems * 3);
        const filtered =
          types.length > 0
            ? data.filter((i) => types.includes(i.type as ActivityType))
            : data;
        setItems(filtered.slice(0, maxItems));
        setFailed(false);
      } catch {
        // A missed refresh keeps the last list.
        setFailed(true);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
    return runVisibleInterval(() => {
      void fetchData();
    }, 60_000);
  }, [maxItems, typesKey]);

  if (loading) {
    return <LoadingState compact label={t("common.loading")} />;
  }

  if (items.length === 0) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-fg-dim">
        {t(failed ? "dashboard.activityLoadFailed" : "homepage.noActivity")}
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle
        title={widget.title || t("homepage.widgetRecentActivityName")}
        icon={<PulseIcon size={12} />}
      />
      <div className="flex-1 overflow-auto">
        {items.map((item) => (
          <div
            key={item.id}
            className={`flex items-center gap-2 px-2 py-1 ${kit.lineBottom}`}
          >
            <ActivityIcon type={item.type} />
            <div className="flex flex-col min-w-0 flex-1">
              <span className="text-small font-strong text-fg truncate">
                {item.hostName}
              </span>
              <span className="text-small text-fg-dim capitalize">
                {item.type.replace("_", " ")}
              </span>
            </div>
            {showTimestamp && (
              <span className="text-small text-fg-dim shrink-0">
                {timeAgo(item.timestamp, language, "narrow")}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

registerWidget<RecentActivityConfig>({
  id: "recent_activity",
  name: "Recent Activity",
  description: "Shows recent terminal, Docker, file, and tunnel activity",
  category: "system",
  icon: <PulseIcon size={16} />,
  defaultConfig: { maxItems: 10, filterTypes: [], showTimestamp: true },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 9 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: RecentActivityWidget,
});
