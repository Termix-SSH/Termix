import { useEffect, useRef } from "react";
import type { MutableRefObject } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { hostIdOf, onDeepLink, startDeepLinks } from "@/lib/deep-links";
import { onConnectItem } from "@/lib/connect-requests";
import { onAddHostLink } from "@/lib/add-host-link";
import { openHostLink } from "@/hosts/link/link-draft";
import type { ConfirmOptions } from "@/components/surface/surface-scope";

// Each link opens a host once, even when a remount replays it.
const handled = new WeakSet<object>();

interface LinkHost {
  id: number | string;
  name?: string | null;
  ip?: string | null;
}

/**
 * termix://host/<id> and the --host=<id> shortcut open a saved host. A link
 * from anywhere else, like a web page, asks first; a shortcut on this
 * computer does not. An add host link, from the desktop scheme or the page
 * address, only fills in the add host form. An ssh, rdp or vnc link and a
 * .rdp file open the Quick Connect page filled in, which asks.
 */
export function useHostLinks<H extends LinkHost>({
  hostsRef,
  ready,
  connectHost,
  confirmRef,
  askToConnect,
}: {
  hostsRef: MutableRefObject<H[]>;
  /** The hosts are loaded and saved tabs are back. */
  ready: boolean;
  connectHost: (host: H) => void;
  confirmRef: MutableRefObject<
    ((options: ConfirmOptions) => Promise<boolean>) | null
  >;
  /** Shows the Quick Connect page, which asks about the link or file. */
  askToConnect: () => void;
}): void {
  const { t } = useTranslation();
  const askRef = useRef(askToConnect);
  askRef.current = askToConnect;
  const connectRef = useRef(connectHost);
  connectRef.current = connectHost;
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (!ready) return;
    startDeepLinks();
    const stopConnect = onConnectItem((item) => {
      if ("connect" in item) askRef.current();
      else if ("off" in item)
        toast(
          tRef.current("hosts.openedLink.off", {
            protocol: item.off.toUpperCase(),
          }),
        );
      else
        toast.error(
          tRef.current(
            item.refused === "file"
              ? "hosts.openedLink.badFile"
              : "hosts.openedLink.badLink",
          ),
        );
    });
    const stopWeb = onAddHostLink(openHostLink);
    const stopApp = onDeepLink((link) => {
      if (handled.has(link)) return;
      const id = hostIdOf(link.url);
      if (id === null) {
        if (openHostLink(link.url)) handled.add(link);
        return;
      }
      handled.add(link);
      const host = hostsRef.current.find((h) => Number(h.id) === id);
      if (!host) return;
      const open = () => connectRef.current(host);
      if (link.source === "command-line") {
        open();
        return;
      }
      const ask = confirmRef.current;
      if (!ask) return;
      void ask({
        title: tRef.current("hosts.openFromLink.title", {
          name: host.name || host.ip || `#${id}`,
        }),
        description: tRef.current("hosts.openFromLink.description"),
        confirmLabel: tRef.current("hosts.openFromLink.confirm"),
        destructive: false,
      }).then((ok) => {
        if (ok) open();
      });
    });
    return () => {
      stopWeb();
      stopApp();
      stopConnect();
    };
  }, [ready, hostsRef, confirmRef]);
}
