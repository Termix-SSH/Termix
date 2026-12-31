import { lazyPart } from "@/lib/lazy-part";
import type { ComponentType } from "react";
import { LinkIcon } from "@/components/icons";
import { getExtension, type TabProps, type TermixApp } from "@/app-api";
import { TunnelAuthPrompts } from "./TunnelAuthPrompts";
import { hostTunnelsEnabled } from "./host-tunnels";

import { TunnelViewContainer } from "./TunnelViewContainer";
import {
  revealTunnelView,
  tunnelViews,
  type TunnelViewRequest,
} from "./tunnel-views";
import { setTunnelsApi } from "./api";
import { hasShellEventStream, userEventsClient } from "@/api/user-events";
import {
  localC2SAvailable,
  setLocalC2S,
  startLocalAutoStart,
} from "./c2s-local-api";
import { ActiveTunnelsCounter } from "./ActiveTunnelsCounter";

// Screens load when first drawn.
const TunnelsCard = lazyPart(() =>
  import("./TunnelsCard").then((m) => m.TunnelsCard),
);
const TunnelsHostTile = lazyPart(() =>
  import("./TunnelsCard").then((m) => m.TunnelsHostTile),
);
const TunnelsScreen = lazyPart(() =>
  import("./TunnelsScreen").then((m) => m.TunnelsScreen),
);
const HostTunnelsSection = lazyPart(() =>
  import("./HostTunnelsSection").then((m) => m.HostTunnelsSection),
);
const PortForwardingPanel = lazyPart(() =>
  import("./views").then((m) => m.PortForwardingPanel),
);
const TunnelStandalone = lazyPart(() =>
  import("./views").then((m) => m.TunnelStandalone),
);
const TunnelWidget = lazyPart(() =>
  import("./views").then((m) => m.TunnelWidget),
);
const TunnelWidgetEditForm = lazyPart(() =>
  import("./views").then((m) => m.TunnelWidgetEditForm),
);

// Matches the homepage canvas grid.
const GRID_SIZE = 30;

function TunnelTabView({ host, tab }: TabProps) {
  return (
    <TunnelsScreen
      host={host}
      requestedView={
        typeof tab.data?.tunnelView === "string"
          ? tab.data.tunnelView
          : undefined
      }
    />
  );
}

export function activate(app: TermixApp): void {
  setLocalC2S(app);
  app.onDispose(() => setLocalC2S(null));
  // Starts the client tunnels set to start on their own, in the desktop app.
  if (localC2SAvailable()) void startLocalAutoStart().catch(() => {});
  app.registerSlotContribution("shell.overlay", {
    actionId: "tunnels.authPrompts",
    titleKey: "tunnels.authTitle",
    kind: "component",
    component: () => (
      <>
        <TunnelAuthPrompts />
        <TunnelViewContainer app={app} />
      </>
    ),
  });
  // apiFor("remote") hands back app.api itself outside the desktop app.
  const remote = app.apiFor("remote");
  setTunnelsApi(app.api, {
    stream: (init) => app.fetch("/status/stream", init),
    events: hasShellEventStream() ? userEventsClient() : null,
    remote: remote === app.api ? null : remote,
  });
  app.onDispose(() => setTunnelsApi(null));

  app.registerAction(
    "tunnels.openView",
    ((input: unknown) => {
      if (!input || typeof input !== "object") return false;
      const request = input as Partial<TunnelViewRequest>;
      if (typeof request.viewId !== "string") return false;
      const entry = getExtension("tunnels.views", request.viewId);
      if (!entry || tunnelViews([entry]).length !== 1) return false;
      const options = { data: { tunnelView: request.viewId } };
      if (request.hostId !== undefined) {
        if (
          typeof request.hostId !== "number" &&
          typeof request.hostId !== "string"
        )
          return false;
        const host = app.getHost(request.hostId);
        if (!host) return false;
        revealTunnelView({ viewId: request.viewId, hostId: host.id });
        app.tabs.openTab(host, "tunnel", options);
      } else {
        revealTunnelView({ viewId: request.viewId });
        app.tabs.openSingletonTab("tunnel", options);
      }
      return true;
    }) as never,
    { permission: "use" },
  );

  // Keeps the "tunnel" tab type and ?view=tunnel links from before the
  // conversion, so saved layouts and recent activity still open here.
  app.registerTab("tunnel", TunnelTabView as ComponentType<TabProps>, {
    icon: LinkIcon,
    titleKey: "nav.tunnels",
    persistent: true,
    hostless: true,
    standalone: TunnelStandalone,
    activityTypes: ["tunnel"],
  });

  app.registerHostAction({
    id: "tunnel",
    titleKey: "nav.tunnels",
    icon: LinkIcon,
    kind: "open",
    order: 40,
    tabType: "tunnel",
    copyUrlView: "tunnel",
    when: (host) => host.enableSsh !== false && hostTunnelsEnabled(host),
  });

  app.registerHostEditorSection({
    id: "tunnels",
    group: "ssh",
    titleKey: "hosts.tabTunnels",
    icon: LinkIcon,
    order: 20,
    component: HostTunnelsSection,
  });

  app.registerPanel("port-forwarding", PortForwardingPanel);
  app.registerRailItem({
    id: "tunnel",
    icon: LinkIcon,
    titleKey: "nav.tunnels",
    kind: "tab",
    group: "tools",
    after: "credentials",
    permission: "use",
  });

  const widgets = "homepage.widgets";
  app.registerExtension(widgets, {
    id: "tunnel_widget",
    name: "Tunnel Manager",
    description: "Embedded SSH tunnel manager for a configured host",
    category: "system",
    icon: <LinkIcon size={16} />,
    defaultConfig: { hostId: 0 },
    defaultSize: { w: GRID_SIZE * 16, h: GRID_SIZE * 10 },
    minSize: { w: GRID_SIZE * 8, h: GRID_SIZE * 6 },
    components: { view: TunnelWidget, editForm: TunnelWidgetEditForm },
  });

  // The dashboard's active tunnel counter.
  app.registerAction(
    "tunnels.open",
    (() => app.tabs.openSingletonTab("tunnel")) as never,
    { permission: "use" },
  );
  app.registerSlotContribution("dashboard.counters", {
    actionId: "tunnels.open",
    titleKey: "tunnels.activeTunnels",
    kind: "component",
    component: (() => (
      <ActiveTunnelsCounter
        onOpen={() => void app.tabs.openSingletonTab("tunnel")}
      />
    )) as never,
  });

  app.registerDashboardCard({
    id: "tunnels",
    titleKey: "nav.tunnels",
    defaultPanel: "side",
    defaultHeight: 220,
    frame: "framed",
    component: TunnelsCard,
  });

  app.registerSlotContribution("host-page.tiles", {
    actionId: "tunnels.hostTile",
    titleKey: "hostTile.title",
    icon: LinkIcon,
    kind: "component",
    component: TunnelsHostTile as unknown as ComponentType<
      Record<string, unknown>
    >,
    when: (context?: { host?: unknown }) =>
      !context?.host || hostTunnelsEnabled(context.host as never),
  });
}
