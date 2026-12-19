import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BarButton, NavRow, RowEndButton } from "@/components/frame-kit";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import { StatusBar } from "@/components/pane";
import { StatusDot } from "@/components/status";
import { XIcon } from "@/components/icons";
import { useShellController } from "@/shell/controller/ShellControllerProvider";
import {
  SLOW_DELAY_MS,
  useConnections,
  useDelay,
  useLiveBackground,
  useReopenBackground,
} from "./use-connections";
import { useServerStatus } from "@/lib/ServerStatusContext";
import { copyToClipboard } from "@/lib/clipboard";
import { ComponentSlot } from "../ActionSlot";
import { useLayout } from "../layout/use-layout";
import { useSyncTone } from "@/features/sync/sync/use-sync-status";
import { JobsButton } from "@/jobs/JobsButton";
import { frontTab } from "./open-page";
import { setToolStatusOutlet } from "./ToolStatus";
import { subscribeTunnelStatuses } from "@/features/tunnels/api";
import { getVersionInfo, releaseUrlFrom } from "@/api/system-status-api";
import { withPluginContext } from "@/plugin-host/scope";
import type { PluginHostRecord } from "@/app-api";
import { menuSeparatorClass } from "@/components/menu-styles";

/** Rows in a bottom bar popover: inside the padding, like menu items. */
const POP_ROW = "rounded-control px-2";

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
  const { hosts } = useShellController();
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
      <PopoverContent
        side="top"
        aria-label={t("frame.tunnels", { count })}
        className="max-h-dialog overflow-auto"
      >
        <Suspense>
          <Tunnels
            hosts={hosts.list as unknown as PluginHostRecord[]}
            isVisible={open}
            showHost
            empty={null}
          />
        </Suspense>
      </PopoverContent>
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
    [active?.id],
  );
  const handle = active ? tabs.handleFor(active.id) : undefined;
  const connected = active ? states[active.id]?.connected : undefined;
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
              tone={connected === false ? "error" : slow ? "warn" : undefined}
            >
              <StatusDot
                tone={
                  connected === false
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
                : t(connected ? "frame.connected" : "frame.disconnected")}
              {connected && delay !== undefined
                ? `, ${t("frame.delayMs", { ms: delay })}`
                : ""}
            </BarButton>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            side="top"
            aria-label={host.name}
            className="p-1"
          >
            <div className="flex flex-col px-2 py-1 text-small text-fg-dim">
              <span className="text-normal text-fg">{host.ip}</span>
              {since && (
                <span>
                  {t("frame.connectedSince", {
                    time: new Date(since).toLocaleTimeString(),
                  })}
                </span>
              )}
              {connected && delay !== undefined && (
                <span>{t("frame.delay", { ms: delay })}</span>
              )}
            </div>
            <div role="separator" className={menuSeparatorClass} />
            <NavRow
              className={POP_ROW}
              label={t("frame.copyAddress")}
              onClick={() => void copyToClipboard(host.ip)}
            />
            {handle?.reconnect && (
              <NavRow
                className={POP_ROW}
                label={t("frame.reconnect")}
                onClick={handle.reconnect}
              />
            )}
            {handle?.disconnect && connected && (
              <NavRow
                className={POP_ROW}
                label={t("frame.disconnect")}
                onClick={handle.disconnect}
              />
            )}
          </PopoverContent>
        </Popover>
      )}
      {active?.type === "hosts" && (
        <span>
          {t("frame.hosts", { count: hosts.list.length })}
          {offline > 0 && t("frame.offline", { count: offline })}
        </span>
      )}
      <span ref={outlet} className="flex min-w-0 items-center gap-2 truncate" />
      <div className="ml-auto flex h-full items-center">
        <JobsButton />
        <RunningTunnels />
        {connectedTabs.length + background.length > 0 && (
          <Popover>
            <PopoverTrigger asChild>
              <BarButton>
                {t("frame.connections", {
                  count: new Set([
                    ...connectedTabs.map((tab) => String(tab.host?.id)),
                    ...background.map(({ record }) => String(record.hostId)),
                  ]).size,
                })}
              </BarButton>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              side="top"
              aria-label={t("frame.connectionsTitle")}
              className="max-h-dialog overflow-y-auto p-1"
            >
              {connectedTabs.map((tab) => (
                <NavRow
                  key={tab.id}
                  className={POP_ROW}
                  label={tab.customLabel ?? tab.label}
                  onClick={() => tabs.setActive(tab.id)}
                  end={
                    <RowEndButton
                      always
                      label={t("common.close")}
                      onClick={() => void tabs.close(tab.id)}
                    >
                      <XIcon />
                    </RowEndButton>
                  }
                />
              ))}
              {background.map(({ record, sessionId }) => (
                <NavRow
                  key={record.id}
                  className={POP_ROW}
                  label={t("frame.leftRunning", { name: record.label })}
                  onClick={() => reopen(record, sessionId)}
                />
              ))}
              <div role="separator" className={menuSeparatorClass} />
              <NavRow
                className={POP_ROW}
                label={t("frame.disconnectAll")}
                onClick={() =>
                  connectedTabs.forEach((tab) =>
                    tabs.handleFor(tab.id)?.disconnect?.(),
                  )
                }
              />
            </PopoverContent>
          </Popover>
        )}
        {isElectron && <SyncNotice />}
        <UpdateReady />
        {!tabBar && (
          <ComponentSlot
            slotId="tabbar.actions"
            props={{ targetTab: tabs.targetTerminal }}
          />
        )}
      </div>
    </StatusBar>
  );
}
