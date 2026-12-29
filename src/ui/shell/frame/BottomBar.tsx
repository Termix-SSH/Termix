import { formatTime } from "@/lib/format";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BarButton } from "@/components/frame-kit";
import { Popover, PopoverTrigger } from "@/components/popover";
import { IconButton } from "@/components/button";
import {
  BarMenu,
  BarMenuFacts,
  BarMenuItem,
  BarMenuLine,
} from "@/components/bar-menu";
import { StatusBar } from "@/components/pane";
import { StatusDot } from "@/components/status";
import {
  CopyIcon,
  HistoryIcon,
  StopIcon,
  SyncIcon,
  XIcon,
} from "@/components/icons";
import { tabIcon } from "../tabUtils";
import { useShellController } from "@/shell/controller/shell-context";
import {
  SLOW_DELAY_MS,
  useConnections,
  useDelay,
  useLiveBackground,
  useReopenBackground,
} from "./use-connections";
import { useServerStatus } from "@/lib/server-status";
import { copyToClipboard } from "@/lib/clipboard";
import { ComponentSlot } from "../ActionSlot";
import { useLayout } from "../layout/use-layout";
import { useSyncTone } from "@/features/sync/sync/use-sync-status";
import { JobsButton } from "@/shell/frame/JobsButton";
import { frontTab } from "./open-page";
import { setToolStatusOutlet } from "@/shell/frame/tool-status-outlet";
import { subscribeTunnelStatuses } from "@/features/tunnels/api";
import { getVersionInfo, releaseUrlFrom } from "@/api/system-status-api";
import { CarefulMark } from "@/components/careful-mark";
import { withPluginContext } from "@/plugin-host/scope";
import type { PluginHostRecord } from "@/app-api";

const BarConnectionDetails = lazy(() =>
  import("@/hosts/connection/BarConnectionDetails").then((m) => ({
    default: m.BarConnectionDetails,
  })),
);

const Tunnels = withPluginContext(
  "tunnels",
  lazy(() =>
    import("@/features/tunnels/TunnelList").then((m) => ({
      default: m.TunnelList,
    })),
  ),
);

function RunningTunnels() {
  const { t } = useTranslation();
  const { hosts, tabs } = useShellController();
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(
    () =>
      subscribeTunnelStatuses((states) =>
        setCount(Object.values(states).filter((s) => s.connected).length),
      ),
    [],
  );
  if (!open && !count) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <BarButton>{t("frame.tunnels", { count })}</BarButton>
      </PopoverTrigger>
      <BarMenu label={t("frame.tunnels", { count })} align="end" wide>
        <Suspense>
          <Tunnels
            hosts={hosts.list as unknown as PluginHostRecord[]}
            isVisible={open}
            showHost
            menu
            empty={null}
          />
        </Suspense>
        <BarMenuLine />
        <BarMenuItem
          icon={tabIcon("tunnel")}
          label={t("frame.openTunnels")}
          onClick={() => {
            setOpen(false);
            tabs.openSingleton("tunnel");
          }}
        />
      </BarMenu>
    </Popover>
  );
}

function SyncNotice() {
  const { t } = useTranslation();
  const { callbacks } = useShellController();
  const tone = useSyncTone();
  if (tone !== "warning" && tone !== "error") return null;
  return (
    <BarButton
      tone={tone === "error" ? "error" : "warn"}
      onClick={() => callbacks.openRailView("sync")}
    >
      {t(tone === "error" ? "frame.syncOffline" : "frame.syncBehind")}
    </BarButton>
  );
}

/** A newer Termix is out. Admins only, as they are the ones who update. */
function UpdateReady() {
  const { t } = useTranslation();
  const { isAdmin, isElectron } = useShellController();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!isAdmin || isElectron) return;
    let live = true;
    getVersionInfo()
      .then((info) => {
        if (live && info.status === "requires_update")
          setUrl(releaseUrlFrom(info));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [isAdmin, isElectron]);
  if (url === null) return null;
  return (
    <BarButton
      tone="warn"
      onClick={() => {
        if (url) window.open(url, "_blank", "noopener,noreferrer");
      }}
    >
      {t("frame.updateReady")}
    </BarButton>
  );
}

export function BottomBar({ phone }: { phone: boolean }) {
  const { tabBar } = useLayout();
  const { tabs, hosts, isElectron } = useShellController();
  const { t } = useTranslation();
  const { getStatus } = useServerStatus();
  const states = useConnections(tabs.list, tabs.handleFor, !phone);
  const active = frontTab(tabs.list, tabs.activeId);
  const outlet = useCallback(
    (node: HTMLSpanElement | null) => {
      if (active) setToolStatusOutlet(active.id, node);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new ref only for another tab
    [active?.id],
  );
  const handle = active ? tabs.handleFor(active.id) : undefined;
  const connected = active ? states[active.id]?.connected : undefined;
  const connecting = !connected && !!(active && states[active.id]?.connecting);
  const delay = useDelay(phone ? undefined : handle, connected);
  const background = useLiveBackground(phone ? [] : tabs.background, tabs.list);
  const reopen = useReopenBackground();
  if (phone)
    return (
      <StatusBar className="empty:hidden">
        <JobsButton phone />
      </StatusBar>
    );
  const host = active?.host;
  const connectedTabs = tabs.list.filter((tab) => states[tab.id]?.connected);
  const offline = hosts.list.filter(
    (h) => getStatus(Number(h.id)) === "offline",
  ).length;
  const since = active && states[active.id]?.since;
  const slow = delay !== undefined && delay > SLOW_DELAY_MS;
  return (
    <StatusBar>
      {host && (
        <Popover>
          <PopoverTrigger asChild>
            <BarButton
              tone={
                connected === false && !connecting
                  ? "error"
                  : slow
                    ? "warn"
                    : undefined
              }
            >
              <StatusDot
                tone={
                  connecting
                    ? "idle"
                    : connected === false
                      ? "bad"
                      : slow
                        ? "warn"
                        : connected
                          ? "ok"
                          : "idle"
                }
              />
              {host.name}{" "}
              {connected === undefined
                ? ""
                : t(
                    connected
                      ? "frame.connected"
                      : connecting
                        ? "frame.connecting"
                        : "frame.disconnected",
                  )}
              {connected && delay !== undefined
                ? `, ${t("frame.delayMs", { ms: delay })}`
                : ""}
              <CarefulMark host={host} />
            </BarButton>
          </PopoverTrigger>
          <BarMenu label={host.name}>
            <BarMenuFacts
              facts={[
                { label: t("frame.address"), value: host.ip },
                ...(since
                  ? [
                      {
                        label: t("frame.since"),
                        value: formatTime(since, { seconds: true }),
                      },
                    ]
                  : []),
                ...(connected && delay !== undefined
                  ? [
                      {
                        label: t("frame.delayLabel"),
                        value: t("frame.delayMs", { ms: delay }),
                      },
                    ]
                  : []),
              ]}
            />
            {connected && handle && active?.type === "terminal" && (
              <Suspense>
                <BarConnectionDetails handle={handle} />
              </Suspense>
            )}
            <BarMenuLine />
            <BarMenuItem
              icon={<CopyIcon />}
              label={t("frame.copyAddress")}
              onClick={() => void copyToClipboard(host.ip)}
            />
            {handle?.reconnect && (
              <BarMenuItem
                icon={<SyncIcon />}
                label={t("frame.reconnect")}
                onClick={handle.reconnect}
              />
            )}
            {handle?.disconnect && connected && (
              <BarMenuItem
                icon={<StopIcon />}
                label={t("frame.disconnect")}
                danger
                onClick={handle.disconnect}
              />
            )}
          </BarMenu>
        </Popover>
      )}
      {active?.type === "hosts" && (
        <span>
          {t("frame.hosts", { count: hosts.list.length })}
          {offline > 0 && t("frame.offline", { count: offline })}
        </span>
      )}
      <span ref={outlet} className="flex min-w-0 items-center gap-2 truncate" />
      <div className="ms-auto flex h-full items-center gap-1">
        <JobsButton />
        <RunningTunnels />
        {connectedTabs.length + background.length > 0 && (
          <Popover>
            <PopoverTrigger asChild>
              <BarButton>
                {t("frame.connections", {
                  count: new Set([
                    ...connectedTabs.map((tab) =>
                      String(tab.host?.id ?? tab.id),
                    ),
                    ...background.map(({ record }) => String(record.hostId)),
                  ]).size,
                })}
              </BarButton>
            </PopoverTrigger>
            <BarMenu label={t("frame.connectionsTitle")} align="end">
              {connectedTabs.map((tab) => (
                <BarMenuItem
                  key={tab.id}
                  icon={tabIcon(tab.type)}
                  label={tab.customLabel ?? tab.label}
                  onClick={() => tabs.setActive(tab.id)}
                  onClose={() => void tabs.close(tab.id)}
                  end={
                    <IconButton
                      label={t("common.close")}
                      onClick={() => void tabs.close(tab.id)}
                    >
                      <XIcon />
                    </IconButton>
                  }
                />
              ))}
              {background.map(({ record, sessionId, startedAt }) => (
                <BarMenuItem
                  key={record.id}
                  icon={<HistoryIcon />}
                  label={t("frame.leftRunning", { name: record.label })}
                  onClick={() => reopen(record, sessionId)}
                  end={
                    startedAt ? (
                      <span className="shrink-0 px-2 text-small text-fg-dim">
                        {formatTime(startedAt)}
                      </span>
                    ) : undefined
                  }
                />
              ))}
              {connectedTabs.length > 0 && (
                <>
                  <BarMenuLine />
                  <BarMenuItem
                    icon={<StopIcon />}
                    label={t("frame.disconnectAll")}
                    onClick={() =>
                      connectedTabs.forEach((tab) =>
                        tabs.handleFor(tab.id)?.disconnect?.(),
                      )
                    }
                  />
                </>
              )}
            </BarMenu>
          </Popover>
        )}
        {isElectron && <SyncNotice />}
        <UpdateReady />
        {tabBar === "off" && (
          <ComponentSlot
            slotId="tabbar.actions"
            props={{ targetTab: tabs.targetTerminal }}
          />
        )}
      </div>
    </StatusBar>
  );
}
