import { useCallback, useEffect, useState } from "react";
import {
  useExtensions,
  useTranslation,
  type PluginHostRecord,
} from "@termix-ssh/plugin-sdk/frontend";
import { TabStrip } from "@/plugin-host/sdk-ui";
import { TunnelTab } from "./TunnelTab";
import { GatewayNotice } from "./GatewayNotice";
import { X11AppsView } from "./X11AppsView";
import { onTunnelViewRequest, tunnelViews } from "./tunnel-views";

const STORAGE_KEY = "tunnels.view";

function storedView(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) || "ssh";
  } catch {
    return "ssh";
  }
}

/** SSH, X11 and sections provided by independent tunnel plugins. */
export function TunnelsHome({
  host,
  requestedView,
}: {
  host?: PluginHostRecord | null;
  requestedView?: string;
}) {
  const { t } = useTranslation();
  const extensions = tunnelViews(useExtensions("tunnels.views"));
  const [selected, setSelected] = useState(() => requestedView ?? storedView());
  const extension = extensions.find((entry) => entry.id === selected);
  // Keep the desired id while plugins load, but never render an absent provider.
  const view = selected === "x11" ? selected : extension ? extension.id : "ssh";

  const change = useCallback((next: string) => {
    setSelected(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* Remembering the view is optional. */
    }
  }, []);

  useEffect(() => {
    if (requestedView) setSelected(requestedView);
  }, [requestedView]);
  useEffect(
    () =>
      onTunnelViewRequest((request) => {
        if (
          request.viewId === requestedView &&
          String(request.hostId ?? "") === String(host?.id ?? "")
        )
          change(request.viewId);
      }),
    [host?.id, requestedView, change],
  );

  const switcher = (
    <>
      <GatewayNotice />
      <TabStrip
        tabs={[
          { id: "ssh", label: t("tunnels.sshTunnels") },
          { id: "x11", label: t("x11.title") },
          ...extensions.map((entry) => ({ id: entry.id, label: entry.title })),
        ]}
        activeTab={view}
        onTabChange={change}
      />
    </>
  );

  if (view === "x11") return <X11AppsView host={host} switcher={switcher} />;
  if (extension && view === extension.id) {
    const View = extension.components.view;
    return (
      <div className="flex h-full min-h-0 flex-col">
        <nav
          className="shrink-0 overflow-x-auto p-2.5"
          aria-label={t("nav.tunnels")}
        >
          {switcher}
        </nav>
        <div className="min-h-0 flex-1 overflow-hidden">
          <View host={host} />
        </div>
      </div>
    );
  }
  return <TunnelTab host={host ?? undefined} switcher={switcher} />;
}
