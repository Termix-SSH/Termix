import { lazy, Suspense, type ComponentType } from "react";
import { Box } from "lucide-react";
import type {
  StandaloneViewProps,
  TabProps,
  TermixApp,
} from "@termix-ssh/plugin-sdk/frontend";
import { dockerWidget } from "./DockerWidget";
import { dockerEnabled, toDockerHost, type DockerHostSource } from "./types";
import { DockerHostsCard } from "./DockerHostsCard";
import { DockerHostTile } from "./DockerHostTile";
import { registerTreeChildren } from "./tree-children";

// The manager and its screens load only when a Docker tab opens.
const DockerManager = lazy(() =>
  import("./DockerManager").then((m) => ({ default: m.DockerManager })),
);
const DockerApp = lazy(() => import("./DockerApp"));

function DockerTab({ host, sshHost, label, isVisible, tab }: TabProps) {
  const record = host ?? (sshHost as DockerHostSource | undefined);
  const focus = (tab?.data as { focus?: { container?: string } } | undefined)
    ?.focus;
  return (
    <Suspense fallback={null}>
      <DockerManager
        focus={focus}
        host={record ? toDockerHost(record) : undefined}
        title={label}
        isVisible={isVisible}
        isTopbarOpen={false}
        embedded={true}
      />
    </Suspense>
  );
}

function DockerStandalone({ hostId }: StandaloneViewProps) {
  return (
    <Suspense fallback={null}>
      <DockerApp hostId={hostId} />
    </Suspense>
  );
}

export function activate(app: TermixApp): void {
  // Host actions filter synchronously, so the permission is read once here.
  let canUse = true;
  void app.hasPermission("use").then((allowed) => {
    canUse = allowed;
  });

  app.registerDashboardCard({
    id: "docker-hosts",
    titleKey: "card.title",
    defaultPanel: "side",
    defaultHeight: 220,
    frame: "framed",
    component: DockerHostsCard,
  });

  app.registerTab("docker", DockerTab, {
    icon: Box,
    titleKey: "nav.docker",
    requiresHost: true,
    noHostMessageKey: "docker.noHostSelected",
    persistent: true,
    activityTypes: ["docker"],
    standalone: DockerStandalone,
    preload: () => import("./DockerManager"),
  });

  app.registerHostAction({
    id: "docker",
    titleKey: "nav.docker",
    icon: Box,
    kind: "open",
    order: 30,
    tabType: "docker",
    copyUrlView: "docker",
    when: (host) => canUse && !!host.enableSsh && dockerEnabled(host),
  });

  app.registerPaletteEntry({
    id: "docker.open",
    titleKey: "nav.docker",
    icon: Box,
    keywords: ["container", "containers", "compose", "podman"],
    scope: "host",
    when: (host) => canUse && !!host?.enableSsh && dockerEnabled(host),
    run: (shell, host) => {
      if (host) shell.openTab(host, "docker");
    },
  });

  app.registerSlotContribution("host-page.tiles", {
    actionId: "docker.hostTile",
    titleKey: "tile.title",
    icon: Box,
    kind: "component",
    component: DockerHostTile as unknown as ComponentType<
      Record<string, unknown>
    >,
    when: (context?: { host?: unknown }) =>
      canUse && (!context?.host || dockerEnabled(context.host as object)),
  });

  const homepageWidgets = "homepage.widgets"; // plugin-id-ok: Homepage widget extension
  app.registerExtension(homepageWidgets, dockerWidget);

  registerTreeChildren(
    app,
    (host) => canUse && !!host.enableSsh && dockerEnabled(host),
  );
}
