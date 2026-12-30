import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { getRecentActivity } from "@/api/dashboard-api";
import { onDesktopAction, startDeepLinks } from "@/lib/deep-links";
import { desktopBridge } from "@/lib/desktop-bridge";
import type { DesktopAction } from "@/types/desktop-bridge";
import { useShell, useShellReader } from "./controller/shell-context";
import { hostShortcuts } from "./host-shortcuts";

/** A connect is logged a moment after its tab opens. */
const RECENT_DELAY_MS = 3000;

/**
 * Desktop only: tells the main process which hosts to offer in the jump list
 * or Dock menu and in which words, and does what a clicked notification or
 * the global shortcut asks for.
 */
export default function DesktopSystem() {
  const { t, i18n } = useTranslation();
  const readShell = useShellReader();
  const hosts = useShell((shell) => shell.hosts.list);
  const hostsLoaded = useShell((shell) => shell.hosts.loaded);
  // Opening or closing a tab may have logged a connect.
  const tabCount = useShell((shell) => shell.tabs.list.length);
  const sent = useRef("");
  const ready = useShell(
    (shell) => shell.hosts.loaded && shell.tabs.ready && shell.pluginsSettled,
  );

  useEffect(() => {
    desktopBridge()?.system?.setTexts({
      lockedAlertTitle: t("deviceSystem.lockedAlertTitle"),
      lockedAlertBody: t("deviceSystem.lockedAlertBody"),
      pinnedHosts: t("deviceSystem.pinnedHosts"),
      recentHosts: t("deviceSystem.recentHosts"),
    });
  }, [t, i18n.language]);

  useEffect(() => {
    if (!hostsLoaded) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const recent = await getRecentActivity(50).catch(() => []);
      if (stale) return;
      const list = hostShortcuts(hosts, recent);
      const text = JSON.stringify(list);
      if (text === sent.current) return;
      sent.current = text;
      desktopBridge()?.system?.setHosts(list);
    }, RECENT_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [hosts, hostsLoaded, tabCount]);

  // Signing out takes this away, and the hosts go with it.
  useEffect(
    () => () => {
      desktopBridge()?.system?.setHosts([]);
    },
    [],
  );

  const act = (action: DesktopAction) => {
    const shell = readShell();
    if (!shell) return;
    const { tabs } = shell;
    if (action.action === "alerts") {
      shell.callbacks.openRailView("alerts");
    } else if (action.action === "terminal") {
      const last = tabs.targetTerminal ?? tabs.terminalTabs.at(-1);
      if (last) tabs.setActive(last.id);
      else tabs.openSingleton("local-terminal");
    } else {
      const host = shell.hosts.list.find((h) => Number(h.id) === action.hostId);
      const show = action.severity === "critical" ? toast.error : toast;
      show(action.title, {
        description: action.body || undefined,
        duration: Infinity,
        closeButton: true,
        action: host
          ? {
              label: t("deviceSystem.openHost"),
              onClick: () => tabs.connectHost(host),
            }
          : undefined,
      });
    }
  };
  const actRef = useRef(act);
  actRef.current = act;

  const [listening, setListening] = useState(false);
  if (ready && !listening) setListening(true);
  useEffect(() => {
    if (!listening) return;
    startDeepLinks();
    return onDesktopAction((action) => actRef.current(action));
  }, [listening]);

  return null;
}
