import { useEffect, useRef, useState } from "react";
import { lastHostId } from "@/lib/device-extras";
import { takeOpenLink, type OpenLink } from "@/lib/open-link";
import { isElectron } from "@/lib/electron";
import { useWakeLock } from "@/lib/wake-lock";
import { invokeAction, listActions } from "@/registry/action-registry";
import { useShellController } from "./controller/shell-context";

/**
 * What the device itself asks of the app: the screen kept on while a session
 * is open, the installed icon's shortcuts, and alerts pushed to this browser.
 * Only loaded when one of those is in use (lib/device-extras).
 */
export default function DeviceExtras() {
  const shell = useShellController();
  const { hosts, tabs } = shell;
  const ready = hosts.loaded && tabs.ready && shell.pluginsSettled;

  useWakeLock(
    tabs.list.some((tab) => !!tab.host || tab.type === "local-terminal"),
  );

  const act = (link: OpenLink) => {
    if (link.open === "alerts") {
      const shows = listActions().some((action) => action.id === "alerts.show");
      if (link.alert && shows) void invokeAction("alerts.show", link.alert);
      else shell.callbacks.openRailView("alerts");
      return;
    }
    if (link.open === "last-host") {
      const last = lastHostId();
      const host = hosts.list.find((entry) => String(entry.id) === last);
      if (host) tabs.connectHost(host);
      else tabs.openSingleton("hosts");
      return;
    }
    if (link.open === "account") {
      tabs.openSingleton("settings", undefined, undefined, {
        section: "account",
      });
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

    void import("@/api/browser-push")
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
