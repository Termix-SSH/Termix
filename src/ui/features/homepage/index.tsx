import { LayoutGrid } from "lucide-react";
import type {
  StandaloneViewProps,
  TabProps,
  TermixApp,
} from "@termix-ssh/plugin-sdk/frontend";
import { shell } from "@/plugin-host/sdk-ui";
import { DashboardView } from "@/features/classic-layout/tabs";
import { ServiceLinksCard } from "./ServiceLinksCard";
import { setHomepageApi } from "./api";
import {
  WIDGET_POINT,
  drainQueuedWidgets,
  toExtension,
} from "./widgets/WidgetRegistry";

// Side-effect imports so widgets register themselves.
import "./widgets/ServiceLinkWidget";
import "./widgets/ClockWidget";
import "./widgets/NotesWidget";
import "./widgets/BookmarkListWidget";
import "./widgets/HostStatusWidget";
import "./widgets/FolderWidget";
import "./widgets/WeatherWidget";
import "./widgets/IframeWidget";
import "./widgets/RssFeedWidget";
import "./widgets/HostGridWidget";
import "./widgets/PingStatusWidget";
import "./widgets/RecentActivityWidget";
import "./widgets/TermixUptimeWidget";
import "./widgets/SystemOverviewWidget";
import "./widgets/SshTerminalWidget";
import "./widgets/QuickConnectWidget";
import "./widgets/CalendarWidget";
import "./widgets/CountdownWidget";
import "./widgets/SearchBarWidget";
import "./widgets/TextBannerWidget";
import "./widgets/ImageWidget";
import "./widgets/MarkdownNotesWidget";
import "./widgets/CustomApiWidget";
import "./widgets/ServiceGridWidget";
import "./widgets/DashboardLinksWidget";
import "./widgets/SearchLinksWidget";
import "./widgets/LinkTreeWidget";

/** Saved Homepage tabs and links show the one dashboard. */
function HomepageTab({ isVisible, shell: tabShell }: TabProps) {
  return <DashboardView isVisible={isVisible} shell={tabShell} />;
}

function HomepageStandalone(_props: StandaloneViewProps) {
  return <DashboardView isVisible shell={shell as never} />;
}

/**
 * Homepage widgets, built in. They sit on the dashboard's grid next to its
 * cards; other plugins still add widget types through homepage.widgets.
 */
export function activate(app: TermixApp): void {
  setHomepageApi(app.api);
  app.onDispose(() => setHomepageApi(null));
  // Host status widgets show other plugins' numbers as plain values.
  app.declareActionSlot({
    id: "homepage.hostMetrics",
    accepts: ["data"],
    shapes: ["bars", "stat", "text"],
    rows: "host",
  });

  for (const widget of drainQueuedWidgets()) {
    app.registerExtension(WIDGET_POINT, toExtension(widget));
  }

  // The phone app still lists this view from the manifest.
  app.registerTab("homepage", HomepageTab, {
    icon: LayoutGrid,
    titleKey: "nav.homepage",
    singleton: true,
    hostless: true,
    standalone: HomepageStandalone,
  });

  // The Homepage is the dashboard now; the palette opens it.
  app.registerPaletteEntry({
    id: "homepage.open",
    titleKey: "nav.homepage",
    icon: LayoutGrid,
    keywords: ["homepage", "widgets"],
    scope: "global",
    run: (shell) => shell.openSingletonTab("dashboard"),
  });

  app.registerDashboardCard({
    id: "service_links",
    titleKey: "dashboard.serviceLinks",
    defaultHeight: 200,
    defaultPanel: "side",
    component: ServiceLinksCard,
  });
}
