import { useEffect, useRef, useState } from "react";
import { takeOpenLink, type OpenLink } from "@/lib/open-link";
import { isElectron } from "@/lib/electron";
import { readLocal, saveLocal } from "@/lib/local-storage";
import { useWakeLock } from "@/lib/wake-lock";
import { invokeAction, listActions } from "@/shell/action-registry";
import { useShellController } from "./controller/shell-context";

const LAST_HOST = "termix.lastHost";

/**
 * What the device itself asks of the app: the screen kept on while a session
 * is open, the installed icon's shortcuts, and alerts pushed to this browser.
 */
export default function DeviceExtras() {
  const shell = useShellController();
  const { hosts, tabs } = shell;
  const ready = hosts.loaded && tabs.ready && shell.pluginsSettled;

  useWakeLock(
    tabs.list.some((tab) => !!tab.host || tab.type === "local-terminal"),
  );

  // For the "Last host" shortcut. A quick connect has no saved host.
  const activeHost = tabs.list.find((tab) => tab.id === tabs.activeId)?.host?.id;
  useEffect(() => {
    if (
      activeHost &&
      hosts.list.some((host) => String(host.id) === String(activeHost))
    ) {
      saveLocal(LAST_HOST, String(activeHost));
    }
  }, [activeHost, hosts.list]);

  const act = (link: OpenLink) => {
    if (link.open === "alerts") {
      const shows = listActions().some((action) => action.id === "alerts.show");
      if (link.alert && shows) void invokeAction("alerts.show", link.alert);
      else shell.callbacks.openRailView("alerts");
      return;
    }
    if (link.open === "last-host") {
      const last = readLocal(LAST_HOST);
      const host = hosts.list.find((entry) => String(entry.id) === last);
      if (host) tabs.connectHost(host);
      else tabs.openSingleton("hosts");
      return;
    }
    tabs.openSingleton(link.open);
  };
  const actRef = useRef(act);
  actRef.current = act;

  const [listening, setListening] = useState(false);
  if (ready && !listening) setListening(true);
  useEffect(() => {
    if (!listening) return;
    const link = takeOpenLink();
    if (link) actRef.current(link);
    if (isElectron() || !("serviceWorker" in navigator)) return;

    void import("@/lib/browser-push")
      .then((push) => push.refreshBrowserAlerts())
      .catch(() => {});

    // A clicked alert, while the app is already open.
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "termix:open") actRef.current(event.data);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () =>
      navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [listening]);

  return null;
}
