import type { ComponentType } from "react";
import { Activity, Server } from "lucide-react";
import type {
  HostEditorSectionProps,
  PluginHostRecord,
  StandaloneViewProps,
  TabProps,
  TermixApp,
} from "@/app-api";
import { HostMetricsTab } from "./HostMetricsTab";
import HostMetricsApp from "./HostMetricsApp";
import { HostStatsTab } from "./HostEditorStatsTab";
import { metricsChartWidget } from "./MetricsChartWidget";
import { useTerminalStatusValue } from "./TerminalMetricsStatus";
import { createHostMetricsApi } from "./host-metrics-api";
import { registerHostStats } from "@/hosts/host-stats";
import { createMetricsSummaryStore } from "./summary-store";
import { createBusiestHostsCard } from "./BusiestHostsCard";
import { metricsEnabledFor } from "./host-filter";
import {
  createDashboardBadgeValue,
  createDashboardRowValue,
  createHomepageValue,
} from "./SummaryViews";
import { createHealthSummaryStore } from "./health-summary";
import { CARD_DEFINITIONS } from "./cards";
import { HOST_PAGE_CARDS, createHostPageTile } from "./HostPageTiles";

type HostMetricsTabConfig = Parameters<typeof HostMetricsTab>[0]["hostConfig"];

function MetricsTab({ sshHost, label, isVisible }: TabProps) {
  return (
    <HostMetricsTab
      hostConfig={sshHost as unknown as HostMetricsTabConfig}
      title={label}
      isVisible={isVisible}
      isTopbarOpen={false}
      embedded={true}
    />
  );
}

function MetricsStandalone({ hostId }: StandaloneViewProps) {
  return <HostMetricsApp hostId={hostId} />;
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

  app.registerTab("host-metrics", MetricsTab, {
    icon: Server,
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
    icon: Server,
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
    icon: Server,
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
    icon: Activity,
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

  app.registerDashboardCard({
    id: "busiest-hosts",
    titleKey: "card.title",
    defaultPanel: "side",
    defaultHeight: 240,
    frame: "framed",
    component: createBusiestHostsCard(metricsApi),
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
      titleKey: CARD_DEFINITIONS[cardId].labelKey,
      icon: Activity,
      kind: "component",
      component: createHostPageTile(
        metricsApi,
        cardId,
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
