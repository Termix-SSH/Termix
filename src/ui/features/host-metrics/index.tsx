import {
  lazy,
  Suspense,
  useSyncExternalStore,
  type ComponentType,
} from "react";
import { PulseIcon, ServerIcon } from "@/components/icons";
import { editHostAction } from "@/components/connection/connection-status";
import {
  invokeAction,
  type HostEditorSectionProps,
  type PluginHostRecord,
  type StandaloneViewProps,
  type TabProps,
  type TermixApp,
} from "@/app-api";
import type { HostMetricsTab as HostMetricsTabType } from "./HostMetricsTab";
import { metricsChartWidget } from "./metrics-chart-widget";
import { useTerminalStatusValue } from "./TerminalMetricsStatus";
import { createHostMetricsApi, type HostMetricsApi } from "./host-metrics-api";
import { createListeners } from "@/lib/listeners";
import { registerHostStats } from "@/hosts/host-stats";
import { createMetricsSummaryStore } from "./summary-store";
import { metricsEnabledFor } from "./host-filter";
import {
  createDashboardBadgeValue,
  createDashboardRowValue,
  createHomepageValue,
} from "./SummaryViews";
import { createHealthSummaryStore } from "./health-summary";
import { HOST_PAGE_CARD_LABELS, HOST_PAGE_CARDS } from "./host-page-cards";
import { lazyPart } from "@/lib/lazy-part";
import { registerUpkeep } from "./upkeep/register";

// The charts load only when a metrics tab opens.
const HostMetricsTab = lazy(() =>
  import("./HostMetricsTab").then((m) => ({ default: m.HostMetricsTab })),
);
const HostMetricsApp = lazy(() => import("./HostMetricsApp"));

type HostMetricsTabConfig = Parameters<
  typeof HostMetricsTabType
>[0]["hostConfig"];

function MetricsTab({ sshHost, host, label, isVisible, shell, tab }: TabProps) {
  return (
    <Suspense fallback={null}>
      <HostMetricsTab
        hostConfig={sshHost as unknown as HostMetricsTabConfig}
        title={label}
        isVisible={isVisible}
        onEditHost={editHostAction(shell, host?.id)}
        onOpenTerminal={
          host ? () => void invokeAction("terminal.open", host) : undefined
        }
        onClose={() => shell.closeTab(tab.id)}
      />
    </Suspense>
  );
}

function MetricsStandalone({ hostId }: StandaloneViewProps) {
  return (
    <Suspense fallback={null}>
      <HostMetricsApp hostId={hostId} />
    </Suspense>
  );
}

const HostStatsTab = lazyPart(() =>
  import("./HostEditorStatsTab").then((m) => m.HostStatsTab),
);

const CompareView = lazyPart(() =>
  import("./compare/CompareView").then((m) => m.CompareView),
);

/** Compare, picked from the hosts selected on the Hosts page. */
function registerCompare(app: TermixApp, api: HostMetricsApi) {
  let picked: number[] | null = null;
  const listeners = createListeners();
  const show = (next: number[] | null) => {
    picked = next;
    listeners.emit();
  };
  function Overlay() {
    const ids = useSyncExternalStore(listeners.subscribe, () => picked);
    return ids ? (
      <CompareView api={api} initialHosts={ids} onClose={() => show(null)} />
    ) : null;
  }
  app.registerAction(
    "host-metrics.compareSelected",
    (ids: string[]) => {
      if (Array.isArray(ids) && ids.length) show(ids.map(Number));
    },
    { permission: "use" },
  );
  app.registerSlotContribution("hosts.selectionActions", {
    actionId: "host-metrics.compareSelected",
    titleKey: "hostMetrics.compare.action",
    icon: PulseIcon,
  });
  app.registerSlotContribution("shell.overlay", {
    actionId: "host-metrics.compare",
    titleKey: "hostMetrics.compare.title",
    kind: "component",
    component: Overlay as never,
  });
}

function MetricsHostSection(props: HostEditorSectionProps) {
  return <HostStatsTab {...props} />;
}

export async function activate(app: TermixApp): Promise<void> {
  const allowed = await app.hasPermission("use");
  const metricsApi = createHostMetricsApi(app.api);
  const summaries = createMetricsSummaryStore(metricsApi);
  app.onDispose(() => summaries.dispose());
  if (allowed) app.onDispose(registerHostStats(summaries));
  const healthSummaries = createHealthSummaryStore(metricsApi);
  app.onDispose(() => healthSummaries.dispose());

  // The latest disk sample, for the file manager's usage bar.
  app.registerAction(
    "host-metrics.disk",
    (async (hostId: number) =>
      (await metricsApi.getMetrics(hostId).catch(() => null))?.disk ??
      null) as never,
    { permission: "use" },
  );

  if (allowed) {
    registerCompare(app, metricsApi);
    registerUpkeep(app);
  }

  app.registerTab("host-metrics", MetricsTab, {
    icon: ServerIcon,
    titleKey: "nav.hostMetrics",
    requiresHost: true,
    noHostMessageKey: "hostMetrics.noHostSelected",
    persistent: true,
    activityTypes: ["server_stats"],
    standalone: MetricsStandalone,
    // Links copied before the rename still open.
    standaloneViews: ["server-stats"],
    preload: () => import("./HostMetricsTab"),
  });

  app.registerHostAction({
    id: "host-metrics",
    titleKey: "nav.hostMetrics",
    icon: ServerIcon,
    kind: "open",
    order: 50,
    tabType: "host-metrics",
    copyUrlView: "host-metrics",
    overview: true,
    when: (host: PluginHostRecord) =>
      allowed && !!host.enableSsh && metricsEnabledFor(host),
  });

  app.registerPaletteEntry({
    id: "host-metrics.open",
    titleKey: "nav.hostMetrics",
    icon: ServerIcon,
    keywords: ["metrics", "cpu", "memory", "disk", "stats", "monitor"],
    scope: "host",
    when: (host) => allowed && !!host?.enableSsh && metricsEnabledFor(host),
    run: (shell, host) => {
      if (host) shell.openTab(host, "host-metrics");
    },
  });

  app.registerHostEditorSection({
    id: "host-metrics",
    group: "ssh",
    titleKey: "hosts.tabHostMetrics",
    icon: PulseIcon,
    order: 70,
    defaults: true,
    component: MetricsHostSection,
  });

  const homepageWidgets = "homepage.widgets";
  app.registerExtension(homepageWidgets, metricsChartWidget);

  // Live CPU, memory and disk bars in the terminal toolbar's expanded view.
  // These are data, drawn by the shell: no frame per row or per tab.
  app.registerSlotContribution("terminal.toolbarStatus", {
    actionId: "host-metrics.terminalStatus",
    titleKey: "nav.hostMetrics",
    kind: "data",
    useValue: useTerminalStatusValue,
    when: (context) => allowed && metricsEnabledFor(context.host),
  });

  // The usage bars in the dashboard's host status card.
  app.registerSlotContribution("dashboard.hostRow", {
    actionId: "host-metrics.dashboardHost",
    titleKey: "nav.hostMetrics",
    kind: "data",
    useValue: createDashboardRowValue(summaries, healthSummaries),
  });

  // A dashboard check that warns or fails replaces the host row's status badge.
  app.registerSlotContribution("dashboard.hostRowBadge", {
    actionId: "host-metrics.dashboardHealthBadge",
    titleKey: "nav.hostMetrics",
    kind: "data",
    useValue: createDashboardBadgeValue(healthSummaries),
  });

  // The numbers in the homepage's host status widget.
  const homepageHost = "homepage.hostMetrics";
  app.registerSlotContribution(homepageHost, {
    actionId: "host-metrics.homepageHost",
    titleKey: "nav.hostMetrics",
    kind: "data",
    useValue: createHomepageValue(summaries),
  });

  // Metrics cards as tiles on Operations Center's host page.
  for (const cardId of HOST_PAGE_CARDS) {
    app.registerSlotContribution("host-page.tiles", {
      actionId: `host-metrics.${cardId}`,
      titleKey: HOST_PAGE_CARD_LABELS[cardId],
      icon: PulseIcon,
      kind: "component",
      component: lazyPart(() =>
        import("./HostPageTiles").then((m) =>
          m.createHostPageTile(metricsApi, cardId),
        ),
      ) as unknown as ComponentType<Record<string, unknown>>,
      when: (context) =>
        allowed &&
        !!(context.host as PluginHostRecord | undefined)?.enableSsh &&
        metricsEnabledFor(context.host as PluginHostRecord),
    });
  }

  app.declareActionSlot({
    id: "host-metrics.managers",
    accepts: ["component"],
    fit: "fill",
  });
  // Buttons before the toolbar's own controls, drawn with { hostId, host }.
  // The snippets plugin puts a host's quick actions here.
  app.declareActionSlot({
    id: "host-metrics.toolbar",
    accepts: ["component"],
    fit: "inline",
  });
}
