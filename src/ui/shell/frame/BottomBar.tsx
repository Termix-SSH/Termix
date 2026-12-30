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
import { useShell } from "@/shell/controller/shell-context";
import type { Host } from "@/types/ui-types";
import type { TabHandle } from "@/app-api";
import {
  SLOW_DELAY_MS,
  useConnections,
  useDelay,
  useLiveBackground,
  useReopenBackground,
  type ConnectionState,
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
  const hosts = useShell((shell) => shell.hosts.list);
  const openSingleton = useShell((shell) => shell.tabs.openSingleton);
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
            hosts={hosts as unknown as PluginHostRecord[]}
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
            openSingleton("tunnel");
          }}
        />
      </BarMenu>
    </Popover>
  );
}

function SyncNotice() {
  const { t } = useTranslation();
  const openRailView = useShell((shell) => shell.callbacks.openRailView);
  const tone = useSyncTone();
  if (tone !== "warning" && tone !== "error") return null;
  return (
    <BarButton
      tone={tone === "error" ? "error" : "warn"}
      onClick={() => openRailView("sync")}
    >
      {t(tone === "error" ? "frame.syncOffline" : "frame.syncBehind")}
    </BarButton>
  );
}

/** A newer Termix is out. Admins only, as they are the ones who update. */
function UpdateReady() {
  const { t } = useTranslation();
  const isAdmin = useShell((shell) => shell.isAdmin);
  const isElectron = useShell((shell) => shell.isElectron);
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

/** The front tab's host: its connection, and what can be done to it. */
function HostStatus({
  host,
  terminal,
  handle,
  connected,
  connecting,
  since,
}: {
  host: Host;
  terminal: boolean;
  handle: TabHandle | null | undefined;
  connected: boolean | undefined;
  connecting: boolean;
  since: number | undefined;
}) {
  const { t } = useTranslation();
  const delay = useDelay(handle, connected);
  const slow = delay !== undefined && delay > SLOW_DELAY_MS;
  const [open, setOpen] = useState(false);
  // Picking a row closes the menu, like any other.
  const pick = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  const dot = connecting
    ? "idle"
    : connected === false
      ? "bad"
      : slow
        ? "warn"
        : connected
          ? "ok"
          : "idle";
  const state = connected
    ? "frame.connected"
    : connecting
      ? "frame.connecting"
      : "frame.disconnected";
  const facts = [{ label: t("frame.address"), value: host.ip }];
  if (since) {
    facts.push({
      label: t("frame.since"),
      value: formatTime(since, { seconds: true }),
    });
  }
  if (connected && delay !== undefined) {
    facts.push({
      label: t("frame.delayLabel"),
      value: t("frame.delayMs", { ms: delay }),
    });
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <BarButton tone={dot === "bad" ? "error" : slow ? "warn" : undefined}>
          <StatusDot tone={dot} />
          {host.name} {connected === undefined ? "" : t(state)}
          {connected && delay !== undefined
            ? `, ${t("frame.delayMs", { ms: delay })}`
            : ""}
          <CarefulMark host={host} />
        </BarButton>
      </PopoverTrigger>
      <BarMenu label={host.name}>
        <BarMenuFacts facts={facts} />
        {connected && handle && terminal && (
          <Suspense>
            <BarConnectionDetails handle={handle} />
          </Suspense>
        )}
        <BarMenuLine />
        <BarMenuItem
          icon={<CopyIcon />}
          label={t("frame.copyAddress")}
          onClick={pick(() => void copyToClipboard(host.ip))}
        />
        {handle?.reconnect && (
          <BarMenuItem
            icon={<SyncIcon />}
            label={t("frame.reconnect")}
            onClick={pick(() => handle.reconnect?.())}
          />
        )}
        {handle?.disconnect && connected && (
          <BarMenuItem
            icon={<StopIcon />}
            label={t("frame.disconnect")}
            danger
            onClick={pick(() => handle.disconnect?.())}
          />
        )}
      </BarMenu>
    </Popover>
  );
}

function HostCount() {
  const { t } = useTranslation();
  const hosts = useShell((shell) => shell.hosts.list);
  const { getStatus } = useServerStatus();
  const offline = hosts.filter(
    (h) => getStatus(Number(h.id)) === "offline",
  ).length;
  return (
    <span>
      {t("frame.hosts", { count: hosts.length })}
      {offline > 0 && t("frame.offline", { count: offline })}
    </span>
  );
}

/** Every live connection, including sessions left running. */
function Connections({ states }: { states: Record<string, ConnectionState> }) {
  const { t } = useTranslation();
  const tabs = useShell((shell) => shell.tabs);
  const background = useLiveBackground(tabs.background, tabs.list);
  const reopen = useReopenBackground();
  const [open, setOpen] = useState(false);
  const pick = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  const connectedTabs = tabs.list.filter((tab) => states[tab.id]?.connected);
  if (connectedTabs.length + background.length === 0) return null;
  const hostCount = new Set([
    ...connectedTabs.map((tab) => String(tab.host?.id ?? tab.id)),
    ...background.map(({ record }) => String(record.hostId)),
  ]).size;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <BarButton>{t("frame.connections", { count: hostCount })}</BarButton>
      </PopoverTrigger>
      <BarMenu label={t("frame.connectionsTitle")} align="end">
        {connectedTabs.map((tab) => (
          <BarMenuItem
            key={tab.id}
            icon={tabIcon(tab.type)}
            label={tab.customLabel ?? tab.label}
            onClick={pick(() => tabs.setActive(tab.id))}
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
            onClick={pick(() => reopen(record, sessionId))}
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
              onClick={pick(() =>
                connectedTabs.forEach((tab) =>
                  tabs.handleFor(tab.id)?.disconnect?.(),
                ),
              )}
            />
          </>
        )}
      </BarMenu>
    </Popover>
  );
}

export function BottomBar({ phone }: { phone: boolean }) {
  const { tabBar } = useLayout();
  const tabs = useShell((shell) => shell.tabs);
  const isElectron = useShell((shell) => shell.isElectron);
  const states = useConnections(tabs.list, tabs.handleFor, !phone);
  const active = frontTab(tabs.list, tabs.activeId);
  const outlet = useCallback(
    (node: HTMLSpanElement | null) => {
      if (active) setToolStatusOutlet(active.id, node);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new ref only for another tab
    [active?.id],
  );
  if (phone)
    return (
      <StatusBar className="empty:hidden">
        <JobsButton phone />
      </StatusBar>
    );
  const state = active ? states[active.id] : undefined;
  return (
    <StatusBar>
      {active?.host && (
        <HostStatus
          host={active.host}
          terminal={active.type === "terminal"}
          handle={tabs.handleFor(active.id)}
          connected={state?.connected}
          connecting={!state?.connected && !!state?.connecting}
          since={state?.since}
        />
      )}
      {active?.type === "hosts" && <HostCount />}
      <span ref={outlet} className="flex min-w-0 items-center gap-2 truncate" />
      <div className="ms-auto flex h-full items-center gap-1">
        <JobsButton />
        <RunningTunnels />
        <Connections states={states} />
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
