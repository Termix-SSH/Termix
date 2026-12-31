import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ComponentSlot } from "@/shell/ActionSlot";
import { DataSlot } from "@/components/data-view/DataSlot";
import { VersionBadge } from "@/components/version-badge";
import { StatStrip } from "@/components/facts";
import { StatusDot } from "@/components/status";
import { RowButton } from "@/components/list";
import { useIsMobile } from "@/hooks/use-mobile";
import { activityTarget } from "@/registry/activity-types";
import {
  defaultConnectAction,
  hostActionsFor,
  listHostActions,
} from "@/registry/host-contributions";
import { getDefaultConnectionTab } from "@/registry/host-connection-tabs";
import { parseServerTime } from "@/lib/server-time";
import { type RecentActivityItem } from "@/api/dashboard-api";
import { type Host, type TabType } from "@/types/ui-types";
import { useTranslation } from "react-i18next";
import {
  GearIcon,
  HistoryIcon,
  KeyIcon,
  PersonIcon,
  PlusIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import { sortHostTree, type SortKey } from "@/sidebar/host-sort";
import { pinnedAndRecent } from "@/dashboard/pinned-and-recent";

type VersionStatus = "up_to_date" | "requires_update" | "beta" | "unknown";

export interface ServerFacts {
  version: string;
  versionStatus: VersionStatus;
  releaseUrl: string;
  uptime: string;
  activeTerminals?: number;
  database: "healthy" | "error";
}

/** One number in the Fleet card, with its caption. Features add their own. */
export function FleetCount({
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
  const className =
    "flex h-auto min-h-touch flex-auto flex-col items-start justify-center gap-1 rounded-control px-2 py-1 pointer-coarse:h-auto";
  const content = (
    <>
      <span dir="ltr" className="flex items-baseline gap-1">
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
    </>
  );
  return onClick ? (
    <RowButton onClick={onClick} className={className}>
      {content}
    </RowButton>
  ) : (
    <div className={className}>{content}</div>
  );
}

export function FleetCard({
  hosts,
  credentialCount,
  server,
  statusLoading,
  onOpenSingletonTab,
}: {
  hosts: Host[];
  credentialCount: number;
  server: ServerFacts;
  statusLoading?: boolean;
  onOpenSingletonTab: (type: TabType) => void;
}) {
  const { t } = useTranslation();
  const checked = hosts.filter((host) => host.statusCheckEnabled !== false);
  const online = checked.filter((host) => host.status === "online").length;
  const offline = statusLoading
    ? 0
    : checked.filter((host) => host.status === "offline").length;
  return (
    <div className="flex h-full min-h-0 flex-wrap items-stretch gap-2 overflow-y-auto px-2 py-1">
      <FleetCount
        label={t("dashboard.fleet.online")}
        value={online}
        of={checked.length}
        tone="ok"
        onClick={() => onOpenSingletonTab("hosts" as TabType)}
      />
      <FleetCount
        label={t("dashboard.fleet.offline")}
        value={offline}
        tone="error"
        onClick={() => onOpenSingletonTab("hosts" as TabType)}
      />
      <FleetCount
        label={t("dashboard.totalCredentials")}
        value={credentialCount}
        onClick={() => onOpenSingletonTab("credentials" as TabType)}
      />
      {server.activeTerminals !== undefined && (
        <FleetCount
          label={t("dashboard.fleet.terminals")}
          value={server.activeTerminals}
        />
      )}
      {/* Counts other features add, like running tunnels. */}
      <ComponentSlot slotId="dashboard.counters" />
      <StatStrip
        className="contents [&>div]:flex-auto [&>div]:flex-col-reverse [&>div]:justify-center [&>div]:gap-1 [&>div]:px-2 [&>div]:py-1 [&_dd]:text-title"
        stats={[
          {
            key: "version",
            label: t("dashboard.fleet.version"),
            value: (
              <span className="inline-flex items-center gap-1">
                {server.version || "-"}
                <VersionBadge
                  status={server.versionStatus}
                  releaseUrl={server.releaseUrl}
                />
              </span>
            ),
          },
          {
            key: "uptime",
            label: t("dashboard.fleet.uptime"),
            value: server.uptime || "-",
          },
          {
            key: "database",
            label: t("dashboard.fleet.database"),
            value:
              server.database === "healthy"
                ? t("dashboard.fleet.ok")
                : t("dashboard.fleet.error"),
            tone: server.database === "error" ? "text-error" : undefined,
          },
        ]}
      />
    </div>
  );
}

function hostAddress(host: Host) {
  return host.username ? `${host.username}@${host.ip}` : host.ip;
}

const HostLine = memo(function HostLine({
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
  const identity = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  // A row already on screen draws its stats before the first paint.
  useLayoutEffect(() => {
    const box = identity.current?.getBoundingClientRect();
    if (showSlots && box && box.height > 0 && box.top < window.innerHeight)
      setSeen(true);
  }, [showSlots]);
  useEffect(() => {
    if (seen || !showSlots || !identity.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setSeen(true);
        observer.disconnect();
      }
    });
    observer.observe(identity.current);
    return () => observer.disconnect();
  }, [seen, showSlots]);
  const status = statusLoading ? "unknown" : (host.status ?? "unknown");
  const context = {
    hostId: Number(host.id),
    host,
    online: status === "online",
  };
  return (
    <RowButton
      onClick={() => onOpen(host)}
      className="h-auto min-h-row flex-wrap gap-y-1 py-1 pointer-coarse:h-auto pointer-coarse:min-h-touch"
    >
      <div
        ref={identity}
        className="flex min-w-0 flex-auto basis-form-label items-center gap-2"
      >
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
      </div>
      {seen && showSlots && !isMobile && (
        <DataSlot
          className="max-w-full flex-wrap"
          slotId="dashboard.hostRow"
          rowKey={host.id}
          context={context}
        />
      )}
      {seen && showSlots && !statusLoading && (
        <DataSlot
          slotId="dashboard.hostRowBadge"
          rowKey={host.id}
          context={context}
        />
      )}
    </RowButton>
  );
});

/** Rows drawn at a time. More follow when the end scrolls near. */
const HOST_CHUNK = 60;

function useChunkedRows<T>(rows: T[]) {
  const [count, setCount] = useState(() =>
    typeof IntersectionObserver === "undefined" ? Infinity : HOST_CHUNK,
  );
  const end = useRef<HTMLDivElement>(null);
  const more = count < rows.length;
  useEffect(() => {
    if (!more || !end.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting))
        setCount((old) => old + HOST_CHUNK);
    });
    observer.observe(end.current);
    return () => observer.disconnect();
    // count: a new observer looks again when the end is still in view.
  }, [more, count]);
  return { shown: more ? rows.slice(0, count) : rows, end, more };
}

/**
 * Pinned and recent hosts, or every host with its status. The second view
 * is what the Host status card showed, so old layouts keep it.
 */
export function HostsCard({
  hosts,
  activity,
  show,
  sort = "default",
  statusLoading,
  isVisible = true,
  onOpenTab,
}: {
  hosts: Host[];
  activity: RecentActivityItem[];
  show: "pinned" | "all";
  /** The order of all hosts. Pinned and recent have their own. */
  sort?: SortKey;
  statusLoading?: boolean;
  /** Row stats from other features only load while the page shows. */
  isVisible?: boolean;
  onOpenTab: (host: Host, type: TabType) => void;
}) {
  const { t } = useTranslation();
  const list = useMemo(
    () =>
      show === "all"
        ? (sortHostTree({ name: "", children: hosts }, sort).children as Host[])
        : pinnedAndRecent(hosts, activity),
    [hosts, activity, show, sort],
  );
  const { shown, end, more } = useChunkedRows(list);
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
  // Rows only redraw when their host changes, so they get one function.
  const open = show === "all" ? overview : connect;
  const openRef = useRef(open);
  useLayoutEffect(() => {
    openRef.current = open;
  });
  const onOpen = useCallback((host: Host) => openRef.current(host), []);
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
      {shown.map((host) => (
        <HostLine
          key={host.id}
          host={host}
          statusLoading={statusLoading}
          showSlots={show === "all" && isVisible}
          onOpen={onOpen}
        />
      ))}
      {more && <div ref={end} className="h-row shrink-0" />}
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
  failed,
  hosts,
  onOpenTab,
}: {
  activity: RecentActivityItem[];
  /** The list could not be read. */
  failed?: boolean;
  hosts: Host[];
  onOpenTab: (host: Host, type: TabType) => void;
}) {
  const { t } = useTranslation();
  if (activity.length === 0) {
    return (
      <p className="p-3 text-normal text-fg-dim">
        {t(
          failed
            ? "dashboard.activityLoadFailed"
            : "dashboard.noRecentActivity",
        )}
      </p>
    );
  }
  return (
    <div className="flex flex-col py-1">
      {activity.map((item) => {
        const host = hosts.find((h) => h.id === String(item.hostId));
        const target = activityTarget(item.type);
        const Icon = target?.icon ?? HistoryIcon;
        const open = () => {
          if (host && target) onOpenTab(host, target.tab);
        };
        return (
          <RowButton key={item.id} onClick={open}>
            <Icon className="size-icon shrink-0 text-fg-dim" />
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
    // A wide card lays the actions out side by side instead of a short stack.
    <div className="@container h-full min-h-0 overflow-y-auto p-1">
      <div
        className={cn(
          "grid min-h-full auto-rows-fr grid-cols-2 gap-1",
          isAdmin ? "@3xl:grid-cols-4" : "@3xl:grid-cols-3",
        )}
      >
        {actions.map(({ icon: Icon, label, onClick }) => (
          <RowButton
            key={label}
            onClick={onClick}
            className="h-auto min-h-touch flex-col justify-center gap-1 rounded-control p-1 text-center pointer-coarse:h-auto [&_svg]:size-6 [&_svg]:shrink-0 [&_svg]:text-fg-dim @3xl:[&_svg]:size-tool-row"
          >
            <Icon />
            <span className="min-w-0">{label}</span>
          </RowButton>
        ))}
      </div>
    </div>
  );
}
