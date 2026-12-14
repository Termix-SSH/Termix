import { PanelShell } from "@/components/panel-layout";
import { lazy, Suspense, type ComponentType } from "react";
import { Bell } from "lucide-react";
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
import { InboxView } from "./InboxView";
import { createAlertsStore, useUnreadCount } from "./store";
import {
  createUserEventsClient,
  hasShellEventStream,
  userEventsClient,
} from "@/lib/user-events";
import { createAlertsApi } from "./api";
import {
  AlertFeedEditForm,
  AlertFeedLabel,
  DEFAULT_ALERT_FEED_CONFIG,
  createAlertFeedWidget,
} from "./AlertFeedWidget";

// The full alerts screen (channels, rules) loads when its tab opens.
const AlertsView = lazy(() =>
  import("./AlertsView").then((m) => ({ default: m.AlertsView })),
);

// The homepage grid step, in pixels.
const GRID_SIZE = 30;

const VIEW_ID = "alerts";

export function activate(app: TermixApp): void {
  const store = createAlertsStore({
    events: hasShellEventStream()
      ? userEventsClient()
      : createUserEventsClient({
          connect: (_topics, init) => app.fetch("/stream", init),
        }),
    loadUnread: async () =>
      (await app.api.get<{ count: number }>("/unread")).data.count,
  });
  const sections = createSectionRequests();

  if (!app.guest) {
    void app.hasPermission("use").then((allowed) => {
      if (allowed) store.start();
    });
  }
  app.onDispose(() => store.stop());

  const openTab = () => app.tabs.openSingletonTab(VIEW_ID);

  function Panel({ active }: PanelProps) {
    if (!active) return null;
    return <InboxView store={store} compact onOpenAll={openTab} />;
  }

  function InboxCard({ isVisible }: DashboardCardProps) {
    const { t } = useTranslation();
    const allowed = usePermission("use");
    if (!allowed) {
      return (
        <p className="p-3 text-xs text-muted-foreground">{t("card.denied")}</p>
      );
    }
    if (!isVisible) return null;
    return <InboxView store={store} compact onOpenAll={openTab} />;
  }

  function AlertsTab() {
    const { t } = useTranslation();
    return (
      <PanelShell
        icon={<Bell className="size-4" />}
        title={t("nav.alerts")}
        scroll={false}
      >
        <Suspense fallback={null}>
          <AlertsView store={store} sections={sections} />
        </Suspense>
      </PanelShell>
    );
  }

  function Toaster() {
    return <AlertToaster store={store} viewId={VIEW_ID} />;
  }

  app.registerRailItem({
    id: VIEW_ID,
    icon: Bell,
    titleKey: "nav.alerts",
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
    icon: Bell,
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
    icon: <Bell size={14} />,
    defaultConfig: DEFAULT_ALERT_FEED_CONFIG,
    defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 10 },
    minSize: { w: GRID_SIZE * 6, h: GRID_SIZE * 5 },
    components: {
      view: createAlertFeedWidget(createAlertsApi(app.api), store) as never,
      editForm: AlertFeedEditForm as never,
      label: AlertFeedLabel as never,
    },
  });

  app.registerPaletteEntry({
    id: "alerts.open",
    titleKey: "nav.alerts",
    icon: Bell,
    keywords: ["alerts", "notifications", "inbox", "unread"],
    scope: "global",
    run: () => openTab(),
  });

  app.registerAction("alerts.open", () => openTab());
  app.registerAction("alerts.openChannels", () => {
    sections.request("channels");
    openTab();
  });
}
