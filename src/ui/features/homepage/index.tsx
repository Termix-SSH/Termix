import { AppsIcon } from "@/components/icons";
import type { StandaloneViewProps, TabProps, TermixApp } from "@/app-api";
import { shell } from "@/registry/shell-bridge";
import { DashboardView } from "@/dashboard/DashboardView";
import { lazyPart } from "@/lib/lazy-part";
import { setHomepageApi } from "./api";
import { startWidgets } from "./widgets/load-widgets";

const ServiceLinksCard = lazyPart(() =>
  import("./ServiceLinksCard").then((m) => m.ServiceLinksCard),
);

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

  app.onDispose(startWidgets(app));

  // The phone app still lists this view from the manifest.
  app.registerTab("homepage", HomepageTab, {
    icon: AppsIcon,
    titleKey: "nav.homepage",
    singleton: true,
    hostless: true,
    standalone: HomepageStandalone,
  });

  // The Homepage is the dashboard now; the palette opens it.
  app.registerPaletteEntry({
    id: "homepage.open",
    titleKey: "nav.homepage",
    icon: AppsIcon,
    keywords: ["homepage", "widgets"],
    scope: "global",
    run: (shell) => shell.openSingletonTab("dashboard"),
  });

  app.registerDashboardCard({
    id: "service_links",
    titleKey: "dashboard.serviceLinks",
    defaultHeight: 200,
    defaultPanel: "side",
    frame: "framed",
    component: ServiceLinksCard,
  });
}
