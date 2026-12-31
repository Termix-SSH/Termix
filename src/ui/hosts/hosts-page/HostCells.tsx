import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { DataSlot } from "@/components/data-view/DataSlot";
import { Meter } from "@/components/meter";
import { useHostStatus } from "@/lib/server-status.js";
import { cn } from "@/lib/utils";
import type { Host } from "@/types/ui-types";
import { lastSeen } from "../host-columns";
import { useHostStats } from "../host-stats";

/** One host's status, so a status change redraws only that host's row. */
function useRowStatus(host: Host) {
  return useHostStatus(Number(host.id), host.statusCheckEnabled !== false);
}

export function NameCell({
  host,
  children,
}: {
  host: Host;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "min-w-0 truncate",
        useRowStatus(host) === "offline" && "text-fg-dim",
      )}
    >
      {children}
    </div>
  );
}

export function StatusStatCell({
  host,
  field,
  stats,
}: {
  host: Host;
  field: "cpu" | "memory" | "disk" | "uptime";
  stats: boolean;
}) {
  const { t } = useTranslation();
  const status = useRowStatus(host);
  if (stats && status === "online")
    return <StatCell host={host} field={field} />;
  if (field !== "uptime") return "-";
  return status === "offline" ? t("hostsPage.offline") : lastSeen(host);
}

export function RowStatsSlot({ host }: { host: Host }) {
  const online = useRowStatus(host) === "online";
  return (
    <DataSlot
      slotId="dashboard.hostRow"
      rowKey={host.id}
      context={{
        host,
        hostId: Number(host.id),
        statColumns: true,
        online,
      }}
      layout="inline"
    />
  );
}

function StatCell({
  host,
  field,
}: {
  host: Host;
  field: "cpu" | "memory" | "disk" | "uptime";
}) {
  const stats = useHostStats(Number(host.id));
  if (field === "uptime") return stats?.uptime?.formatted || lastSeen(host);
  const percent = stats?.[field]?.percent ?? null;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Meter percent={percent} className="min-w-0 flex-1" />
      <span className="shrink-0 font-mono">
        {percent === null ? "-" : Math.round(percent) + "%"}
      </span>
    </div>
  );
}
