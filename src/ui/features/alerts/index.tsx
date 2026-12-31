import { lazyPart } from "@/lib/lazy-part";
import { lazy, Suspense, type ComponentType } from "react";
import { BellIcon } from "@/components/icons";
import {
  usePermission,
  useTranslation,
  type DashboardCardProps,
  type PanelProps,
  type TabProps,
  type TermixApp,
} from "@/app-api";
import { AlertToaster } from "./AlertToaster";
import { createSectionRequests } from "./sections";
import { createAlertsStore, useUnreadCount } from "./store";
import {
  createUserEventsClient,
  hasShellEventStream,
  userEventsClient,
} from "@/api/user-events";
import { createAlertsApi } from "./api";
import { createMaintenanceStore } from "./maintenance-store";
import { registerMaintenance } from "./muted-host";
import { GRID_SIZE } from "@/registry/homepage-widget";

// Screens load when first drawn.
const BellMenu = lazyPart(() => import("./BellMenu").then((m) => m.BellMenu));
const AlertFeedEditForm = lazyPart(() =>
  import("./AlertFeedWidget").then((m) => m.AlertFeedEditForm),
);

// The full alerts screen (channels, rules) loads when its tab opens.
const AlertsView = lazy(() =>
  import("./AlertsView").then((m) => ({ default: m.AlertsView })),
);

const VIEW_ID = "alerts";

/** The widget's name in the homepage add menu, in this plugin's locale. */
function AlertFeedLabel({ part }: { part: "name" | "description" }) {
  const { t } = useTranslation();
  return <>{t(part === "name" ? "widget.name" : "widget.description")}</>;
}

export function activate(app: TermixApp): void {
  const events = hasShellEventStream()
    ? userEventsClient()
    : createUserEventsClient({
        connect: (_topics, init) => app.fetch("/stream", init),
      });
  const store = createAlertsStore({
    events,
    loadUnread: async () =>
      (await app.api.get<{ count: number }>("/unread")).data.count,
  });
  const sections = createSectionRequests();
  const maintenance = createMaintenanceStore({
    events,
    loadMuted: () => createAlertsApi(app.api).mutedHosts(),
  });
  let canUse = false;

  if (!app.guest) {
    void app.hasPermission("use").then((allowed) => {
      canUse = allowed;
      if (!allowed) return;
      store.start();
      maintenance.start();
    });
    registerMaintenance(app, maintenance, () => canUse);
  }
  app.onDispose(() => {
    store.stop();
    maintenance.stop();
  });

  const openTab = () => app.tabs.openSingletonTab(VIEW_ID);

  function Panel({ active }: PanelProps) {
    if (!active) return null;
    return <BellMenu store={store} onOpenPage={openTab} />;
  }

  function InboxCard({ isVisible }: DashboardCardProps) {
    const { t } = useTranslation();
    const allowed = usePermission("use");
    if (!allowed) {
      return <p className="p-3 text-fg-dim">{t("card.denied")}</p>;
    }
    if (!isVisible) return null;
    return (
      <BellMenu store={store} onOpenPage={openTab} limit={25} title={false} />
    );
  }

  function AlertsTab() {
    return (
      <Suspense fallback={null}>
        <AlertsView
          store={store}
          sections={sections}
          maintenance={maintenance}
        />
      </Suspense>
    );
  }

  function Toaster() {
    return <AlertToaster store={store} viewId={VIEW_ID} />;
  }

  app.registerRailItem({
    id: VIEW_ID,
    icon: BellIcon,
    titleKey: "nav.alerts",
    kind: "tab",
    placement: "footer",
    simplePreset: true,
    promotable: true,
    rightDockable: true,
    separatorAfter: false,
    permission: "use",
    useBadge: () => useUnreadCount(store),
  });
  app.registerPanel(VIEW_ID, Panel);
  app.registerTab(VIEW_ID, AlertsTab as ComponentType<TabProps>, {
    icon: BellIcon,
    titleKey: "nav.alerts",
    singleton: true,
    hostless: true,
    panelFrame: true,
  });

  app.registerDashboardCard({
    id: "alerts-inbox",
    titleKey: "card.title",
    defaultPanel: "side",
    defaultHeight: 280,
    frame: "framed",
    component: InboxCard,
  });

  app.registerSlotContribution("shell.overlay", {
    actionId: "alerts.toaster",
    titleKey: "nav.alerts",
    kind: "component",
    component: Toaster as ComponentType<Record<string, unknown>>,
  });

  const homepageWidgets = "homepage.widgets";
  app.registerExtension(homepageWidgets, {
    id: "alert_feed",
    name: "Alert Feed",
    description: "Your latest alerts",
    category: "monitoring",
    icon: <BellIcon />,
    defaultConfig: { maxItems: 10, showRead: false },
    defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 10 },
    minSize: { w: GRID_SIZE * 6, h: GRID_SIZE * 5 },
    components: {
      view: lazyPart(() =>
        import("./AlertFeedWidget").then((m) =>
          m.createAlertFeedWidget(createAlertsApi(app.api), store),
        ),
      ) as never,
      editForm: AlertFeedEditForm as never,
      label: AlertFeedLabel as never,
    },
  });

  app.registerPaletteEntry({
    id: "alerts.open",
    titleKey: "nav.alerts",
    icon: BellIcon,
    keywords: ["alerts", "notifications", "inbox", "unread"],
    scope: "global",
    run: () => openTab(),
  });

  app.registerAction("alerts.open", () => openTab());
  app.registerAction("alerts.show", (id: unknown) => {
    sections.requestItem(Number(id));
    openTab();
  });
  app.registerAction("alerts.openChannels", () => {
    sections.request("channels");
    openTab();
  });
}
