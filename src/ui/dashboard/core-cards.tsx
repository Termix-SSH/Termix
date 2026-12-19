import { useEffect, useState } from "react";
import { ComponentSlot } from "@/shell/ActionSlot";
import { DataSlot } from "@/components/data-view/DataSlot";
import { VersionBadge } from "@/components/version-badge";
import { Meter } from "@/components/meter";
import { StatusDot } from "@/components/status";
import { RowButton } from "@/components/list-row";
import { useIsMobile } from "@/hooks/use-mobile";
import { activityTarget } from "@/lib/activity-types";
import {
  defaultConnectAction,
  hostActionsFor,
  listHostActions,
} from "@/sidebar/host-contributions";
import { getDefaultConnectionTab } from "@/lib/host-connection-tabs";
import { createPluginApi } from "@/lib/plugin-transport";
import { parseServerTime } from "@/lib/server-time";
import { cachedHostStats } from "@/hosts/host-stats";
import { type RecentActivityItem } from "@/api/dashboard-api";
import { type Host, type TabType } from "@/types/ui-types";
import { useTranslation } from "react-i18next";
import { GearIcon, KeyIcon, PersonIcon, PlusIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

export type VersionStatus =
  "up_to_date" | "requires_update" | "beta" | "unknown";

export interface ServerFacts {
  version: string;
  versionStatus: VersionStatus;
  releaseUrl: string;
  uptime: string;
  database: "healthy" | "error";
}

interface SummaryRow {
  hostId: number;
  cpu: number | null;
  memory: number | null;
}

const HOT = 75;
const HOT_LIMIT = 3;
const SUMMARY_MS = 60_000;

/** The newest stats of every host, in one request, while the card shows. */
function useSummary(isVisible: boolean): SummaryRow[] {
  const [rows, setRows] = useState<SummaryRow[]>([]);
  useEffect(() => {
    if (!isVisible) return;
    let stop = false;
    const load = () => {
      if (document.visibilityState === "hidden") return;
      createPluginApi("host-metrics")
        .get<SummaryRow[]>("/metrics/summary")
        .then((res) => {
          if (!stop && Array.isArray(res.data)) setRows(res.data);
        })
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, SUMMARY_MS);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [isVisible]);
  return rows;
}

function hotSpots(
  rows: SummaryRow[],
  hosts: Host[],
  key: "cpu" | "memory",
): { host: Host; value: number }[] {
  const byId = new Map(hosts.map((host) => [Number(host.id), host]));
  return rows
    .filter((row) => (row[key] ?? 0) >= HOT && byId.has(row.hostId))
    .sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0))
    .slice(0, HOT_LIMIT)
    .map((row) => ({ host: byId.get(row.hostId)!, value: row[key]! }));
}

function Count({
  label,
  value,
  of,
  tone,
  onClick,
}: {
  label: string;
  value: number;
  of?: number;
  tone?: "ok" | "error";
  onClick?: () => void;
}) {
  return (
    <RowButton
      onClick={() => onClick?.()}
      className="h-auto flex-col items-start gap-1 rounded-control px-2 py-1"
    >
      <span className="flex items-baseline gap-1">
        <span
          className={cn(
            "text-title font-strong tabular-nums",
            tone === "ok" && value > 0 && "text-ok",
            tone === "error" && value > 0 && "text-error",
          )}
        >
          {value}
        </span>
        {of !== undefined && (
          <span className="text-small text-fg-dim">/ {of}</span>
        )}
      </span>
      <span className="truncate text-small text-fg-dim">{label}</span>
    </RowButton>
  );
}

function HotList({
  label,
  spots,
  onOpen,
}: {
  label: string;
  spots: { host: Host; value: number }[];
  onOpen: (host: Host) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 flex-col gap-1 px-2 py-1 @2xl:row-span-2">
      <span className="text-small text-fg-dim">{label}</span>
      {spots.length === 0 ? (
        <span className="text-small text-fg-dim">
          {t("dashboard.fleet.calm")}
        </span>
      ) : (
        spots.map(({ host, value }) => (
          <button
            key={host.id}
            type="button"
            onClick={() => onOpen(host)}
            className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-2 text-left text-small hover:text-link"
          >
            <span className="truncate">{host.name || host.ip}</span>
            <span className="font-mono">{Math.round(value)}%</span>
          </button>
        ))
      )}
    </div>
  );
}

/**
 * Fleet numbers: hosts on and off, the hosts running hot on CPU and memory,
 * and one line about this server. Took the place of the status strip, the
 * counters strip and Busiest hosts.
 */
export function FleetCard({
  hosts,
  credentialCount,
  server,
  isVisible,
  statusLoading,
  onOpenSingletonTab,
  onOpenTab,
}: {
  hosts: Host[];
  credentialCount: number;
  server: ServerFacts;
  isVisible: boolean;
  statusLoading?: boolean;
  onOpenSingletonTab: (type: TabType) => void;
  onOpenTab: (host: Host, type: TabType) => void;
}) {
  const { t } = useTranslation();
  const rows = useSummary(isVisible);
  const checked = hosts.filter((host) => host.statusCheckEnabled !== false);
  const online = checked.filter((host) => host.status === "online").length;
  const offline = statusLoading
    ? 0
    : checked.filter((host) => host.status === "offline").length;
  const openStats = (host: Host) => onOpenTab(host, "host-metrics" as TabType);
  return (
    <div className="@container h-full min-h-0 overflow-y-auto p-2">
      {/* Goes by the card width: the edit panel can make it narrow on a wide screen. */}
      <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-[auto_auto_auto_1fr_1fr] @2xl:grid-rows-[auto_1fr]">
        <Count
          label={t("dashboard.fleet.online")}
          value={online}
          of={checked.length}
          tone="ok"
          onClick={() => onOpenSingletonTab("hosts" as TabType)}
        />
        <Count
          label={t("dashboard.fleet.offline")}
          value={offline}
          tone="error"
          onClick={() => onOpenSingletonTab("hosts" as TabType)}
        />
        <Count
          label={t("dashboard.totalCredentials")}
          value={credentialCount}
          onClick={() => onOpenSingletonTab("credentials" as TabType)}
        />
        <HotList
          label={t("dashboard.fleet.cpuHot")}
          spots={hotSpots(rows, hosts, "cpu")}
          onOpen={openStats}
        />
        <HotList
          label={t("dashboard.fleet.memoryHot")}
          spots={hotSpots(rows, hosts, "memory")}
          onOpen={openStats}
        />
        {/* Sits under the counts, beside the hot lists, so three hot hosts fit. */}
        <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 self-end px-2 text-small text-fg-dim @2xl:col-span-3">
          <span className="inline-flex items-center gap-1">
            Termix {server.version || "-"}
            <VersionBadge
              status={server.versionStatus}
              releaseUrl={server.releaseUrl}
            />
          </span>
          <span>{t("dashboard.fleet.up", { time: server.uptime || "-" })}</span>
          <span
            className={server.database === "error" ? "text-error" : undefined}
          >
            {server.database === "healthy"
              ? t("dashboard.fleet.databaseOk")
              : t("dashboard.fleet.databaseError")}
          </span>
          {/* Counters other features add, like running tunnels. */}
          <ComponentSlot slotId="dashboard.counters" />
        </div>
      </div>
    </div>
  );
}

function hostAddress(host: Host) {
  return host.username ? `${host.username}@${host.ip}` : host.ip;
}

function HostLine({
  host,
  statusLoading,
  showSlots,
  onOpen,
}: {
  host: Host;
  statusLoading?: boolean;
  showSlots?: boolean;
  onOpen: (host: Host) => void;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const status = statusLoading ? "unknown" : (host.status ?? "unknown");
  const sample = cachedHostStats(Number(host.id));
  const context = {
    hostId: Number(host.id),
    host,
    online: status === "online",
  };
  return (
    <RowButton onClick={() => onOpen(host)}>
      <StatusDot
        tone={
          status === "online" ? "ok" : status === "offline" ? "bad" : "idle"
        }
        title={t(`hostsPage.${status}`)}
      />
      <span className="min-w-0 truncate">{host.name || host.ip}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-small text-fg-dim">
        {hostAddress(host)}
      </span>
      {showSlots && !isMobile && (
        <DataSlot
          slotId="dashboard.hostRow"
          rowKey={host.id}
          context={context}
        />
      )}
      {sample && status === "online" && !isMobile && (
        <span className="flex w-1/5 shrink-0 flex-col gap-1">
          <Meter
            percent={sample.cpu.percent ?? null}
            name={t("hostsPage.cpu")}
          />
          <Meter
            percent={sample.memory.percent ?? null}
            name={t("hostsPage.memory")}
          />
        </span>
      )}
      {showSlots && !statusLoading && (
        <DataSlot
          slotId="dashboard.hostRowBadge"
          rowKey={host.id}
          context={context}
        />
      )}
    </RowButton>
  );
}

const RECENT_LIMIT = 8;

/** Pinned hosts first, then the ones opened last, with no repeats. */
export function pinnedAndRecent(
  hosts: Host[],
  activity: RecentActivityItem[],
): Host[] {
  const pinned = hosts.filter((host) => host.pin);
  const seen = new Set(pinned.map((host) => host.id));
  const byId = new Map(hosts.map((host) => [host.id, host]));
  const recent: Host[] = [];
  for (const item of activity) {
    const host = byId.get(String(item.hostId));
    if (!host || seen.has(host.id)) continue;
    seen.add(host.id);
    recent.push(host);
    if (recent.length >= RECENT_LIMIT) break;
  }
  return [...pinned, ...recent];
}

/**
 * Pinned and recent hosts, or every host with its status. The second view
 * is what the Host status card showed, so old layouts keep it.
 */
export function HostsCard({
  hosts,
  activity,
  show,
  statusLoading,
  isVisible = true,
  onOpenTab,
}: {
  hosts: Host[];
  activity: RecentActivityItem[];
  show: "pinned" | "all";
  statusLoading?: boolean;
  /** Row stats from other features only load while the page shows. */
  isVisible?: boolean;
  onOpenTab: (host: Host, type: TabType) => void;
}) {
  const { t } = useTranslation();
  const list =
    show === "all"
      ? hosts.filter((host) => host.statusCheckEnabled !== false)
      : pinnedAndRecent(hosts, activity);
  const connect = (host: Host) => {
    const type = getDefaultConnectionTab(host);
    if (type) onOpenTab(host, type);
  };
  // The all hosts view opened a host's stats first, as Host status did.
  const overview = (host: Host) => {
    const actions = hostActionsFor(listHostActions(), host);
    const target =
      actions.find((action) => action.overview)?.tabType ??
      defaultConnectAction(actions, host)?.tabType;
    if (target) onOpenTab(host, target);
  };
  if (list.length === 0) {
    return (
      <p className="p-3 text-normal text-fg-dim">
        {show === "all"
          ? t("dashboardTab.noHostsConfigured")
          : t("dashboard.hosts.empty")}
      </p>
    );
  }
  return (
    <div className="flex flex-col py-1">
      {list.map((host) => (
        <HostLine
          key={host.id}
          host={host}
          statusLoading={statusLoading}
          showSlots={show === "all" && isVisible}
          onOpen={show === "all" ? overview : connect}
        />
      ))}
    </div>
  );
}

function ago(ts: string, justNow: string) {
  const diff = Math.floor((Date.now() - parseServerTime(ts).getTime()) / 1000);
  if (diff < 60) return justNow;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

export function RecentActivityList({
  activity,
  hosts,
  onOpenTab,
}: {
  activity: RecentActivityItem[];
  hosts: Host[];
  onOpenTab: (host: Host, type: TabType) => void;
}) {
  const { t } = useTranslation();
  if (activity.length === 0) {
    return (
      <p className="p-3 text-normal text-fg-dim">
        {t("dashboard.noRecentActivity")}
      </p>
    );
  }
  return (
    <div className="flex flex-col py-1">
      {activity.map((item) => {
        const host = hosts.find((h) => h.id === String(item.hostId));
        const target = activityTarget(item.type);
        const open = () => {
          if (host && target) onOpenTab(host, target.tab);
        };
        return (
          <RowButton key={item.id} onClick={open}>
            <span className="min-w-0 truncate">{item.hostName}</span>
            <span className="min-w-0 flex-1 truncate text-small text-fg-dim">
              {target?.labelKey
                ? t(target.labelKey)
                : item.type.replace("_", " ")}
            </span>
            <span className="shrink-0 font-mono text-small text-fg-dim">
              {ago(item.timestamp, t("dashboard.justNow"))}
            </span>
          </RowButton>
        );
      })}
    </div>
  );
}

export function QuickActions({
  onOpenSingletonTab,
  isAdmin,
}: {
  onOpenSingletonTab: (type: TabType, pendingEvent?: string) => void;
  isAdmin: boolean;
}) {
  const { t } = useTranslation();
  const actions = [
    {
      icon: PlusIcon,
      label: t("dashboard.addHost"),
      onClick: () =>
        onOpenSingletonTab("host-manager", "host-manager:add-host"),
    },
    {
      icon: KeyIcon,
      label: t("dashboard.addCredential"),
      onClick: () =>
        onOpenSingletonTab("host-manager", "host-manager:add-credential"),
    },
    ...(isAdmin
      ? [
          {
            icon: GearIcon,
            label: t("dashboard.adminSettings"),
            onClick: () => onOpenSingletonTab("admin-settings"),
          },
        ]
      : []),
    {
      icon: PersonIcon,
      label: t("dashboard.userProfile"),
      onClick: () => onOpenSingletonTab("user-profile"),
    },
  ];
  return (
    <div className="flex flex-col py-1">
      {actions.map(({ icon: Icon, label, onClick }) => (
        <RowButton
          key={label}
          onClick={onClick}
          className="[&_svg]:size-icon [&_svg]:text-fg-dim"
        >
          <Icon />
          <span className="truncate">{label}</span>
        </RowButton>
      ))}
    </div>
  );
}
