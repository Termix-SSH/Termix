import type { ComponentType } from "react";
import { Network } from "lucide-react";
import {
  getExtension,
  type TabProps,
  type TermixApp,
} from "@termix-ssh/plugin-sdk/frontend";
import { TunnelAuthPrompts } from "./TunnelAuthPrompts";
import { hostTunnelsEnabled } from "./host-tunnels";
import { TunnelsCard, TunnelsHostTile } from "./TunnelsCard";
import { TunnelsHome } from "./TunnelsHome";
import { TunnelViewContainer } from "./TunnelViewContainer";
import {
  revealTunnelView,
  tunnelViews,
  type TunnelViewRequest,
} from "./tunnel-views";
import { HostTunnelsSection } from "./HostTunnelsSection";
import {
  PortForwardingPanel,
  TunnelStandalone,
  TunnelWidget,
  TunnelWidgetEditForm,
} from "./views";
import { setTunnelsApi } from "./api";
import {
  localC2SAvailable,
  setLocalC2S,
  startLocalAutoStart,
} from "./c2s-local-api";
import { ActiveTunnelsCounter } from "./ActiveTunnelsCounter";

// Matches the homepage canvas grid.
const GRID_SIZE = 30;

function TunnelTabView({ host, tab }: TabProps) {
  return (
    <TunnelsHome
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
    icon: Network,
    titleKey: "nav.tunnels",
    persistent: true,
    hostless: true,
    standalone: TunnelStandalone,
    activityTypes: ["tunnel"],
  });

  app.registerHostAction({
    id: "tunnel",
    titleKey: "nav.tunnels",
    icon: Network,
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
    icon: Network,
    order: 20,
    component: HostTunnelsSection,
  });

  app.registerPanel("port-forwarding", PortForwardingPanel);
  app.registerRailItem({
    id: "tunnel",
    icon: Network,
    titleKey: "nav.tunnels",
    kind: "tab",
    group: "tools",
    after: "credentials",
    permission: "use",
  });
  app.registerRailItem({
    id: "port-forwarding",
    icon: Network,
    titleKey: "nav.portForwarding",
    kind: "panel",
    electronOnly: true,
    separatorAfter: true,
    after: "credentials",
    permission: "use",
  });

  const widgets = "homepage.widgets"; // plugin-id-ok: shared widget extension
  app.registerExtension(widgets, {
    id: "tunnel_widget",
    name: "Tunnel Manager",
    description: "Embedded SSH tunnel manager for a configured host",
    category: "system",
    icon: <Network size={14} />,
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
    icon: Network,
    kind: "component",
    component: TunnelsHostTile as unknown as ComponentType<
      Record<string, unknown>
    >,
    when: (context?: { host?: unknown }) =>
      !context?.host || hostTunnelsEnabled(context.host as never),
  });
}
