import { lazyPart } from "@/lib/lazy-part";
import { editHostAction } from "@/components/connection/connection-status";
import { lazy, Suspense, type ComponentType } from "react";
import { ContainerIcon } from "@/components/icons";
import {
  invokeAction,
  type StandaloneViewProps,
  type TabProps,
  type TermixApp,
} from "@/app-api";
import { dockerWidget } from "./DockerWidget";
import { dockerEnabled, toDockerHost, type DockerHostSource } from "./types";
import { registerTreeChildren } from "./tree-children";

// Screens load when first drawn.
const DockerHostsCard = lazyPart(() =>
  import("./DockerHostsCard").then((m) => m.DockerHostsCard),
);
const DockerHostTile = lazyPart(() =>
  import("./DockerHostTile").then((m) => m.DockerHostTile),
);

// The manager and its screens load only when a Docker tab opens.
const DockerScreen = lazy(() =>
  import("./DockerScreen").then((m) => ({ default: m.DockerScreen })),
);
const DockerApp = lazy(() => import("./DockerApp"));

function DockerTab({ host, sshHost, isVisible, tab, shell }: TabProps) {
  const record = host ?? (sshHost as DockerHostSource | undefined);
  const focus = (tab?.data as { focus?: { container?: string } } | undefined)
    ?.focus;
  return (
    <Suspense fallback={null}>
      <DockerScreen
        focus={focus}
        host={record ? toDockerHost(record) : undefined}
        isVisible={isVisible}
        onEditHost={editHostAction(shell, record?.id)}
        onOpenTerminal={
          host && (() => void invokeAction("terminal.open", host))
        }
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
    icon: ContainerIcon,
    titleKey: "nav.docker",
    requiresHost: true,
    noHostMessageKey: "docker.noHostSelected",
    persistent: true,
    activityTypes: ["docker"],
    standalone: DockerStandalone,
    preload: () => import("./DockerScreen"),
  });

  app.registerHostAction({
    id: "docker",
    titleKey: "nav.docker",
    icon: ContainerIcon,
    kind: "open",
    order: 30,
    tabType: "docker",
    copyUrlView: "docker",
    when: (host) => canUse && !!host.enableSsh && dockerEnabled(host),
  });

  app.registerPaletteEntry({
    id: "docker.open",
    titleKey: "nav.docker",
    icon: ContainerIcon,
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
    icon: ContainerIcon,
    kind: "component",
    component: DockerHostTile as unknown as ComponentType<
      Record<string, unknown>
    >,
    when: (context?: { host?: unknown }) =>
      canUse && (!context?.host || dockerEnabled(context.host as object)),
  });

  const homepageWidgets = "homepage.widgets";
  app.registerExtension(homepageWidgets, dockerWidget);

  registerTreeChildren(
    app,
    (host) => canUse && !!host.enableSsh && dockerEnabled(host),
  );
}
