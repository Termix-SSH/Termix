import {
  DashboardIcon,
  GearIcon,
  KeyIcon,
  PencilIcon,
  PlugIcon,
  PlusIcon,
  ServerIcon,
  ZapIcon,
} from "@/components/icons";
import type { TabProps, TermixApp } from "@/app-api";
import { DashboardComponent, HostTreeComponent } from "./components";
import { RetiredManageTab } from "@/shell/RetiredManageTab";
import { DashboardTabType } from "@/dashboard/DashboardView";
import { lazyPart } from "@/lib/lazy-part";
import { setReportOpener } from "@/shell/report-bug";
import { carryOverLayoutStorage } from "@/sidebar/retired-layout-storage";

// Pages other than the dashboard load when first opened, or a few seconds
// after the first screen.
const HostsPage = lazyPart(() =>
  import("@/hosts/HostsPage").then((m) => m.HostsPage),
);
const QuickConnectPage = lazyPart(() =>
  import("@/shell/frame/ConnectionPages").then((m) => m.QuickConnectPage),
);
const ConnectionsPage = lazyPart(() =>
  import("@/shell/frame/ConnectionPages").then((m) => m.ConnectionsPage),
);
const CredentialsPage = lazyPart<TabProps>(() =>
  import("@/credential/CredentialsPage").then((m) => m.CredentialsPage),
);
const HostOverview = lazyPart(() =>
  import("@/hosts/HostOverview").then((m) => m.HostOverview),
);
const AddHostPage = lazyPart(() =>
  import("@/hosts/editor/AddHostPage").then((m) => m.AddHostPage),
);
const HostEditPage = lazyPart(() =>
  import("@/hosts/editor/HostEditPage").then((m) => m.HostEditPage),
);
const HostDefaultsPage = lazyPart(() =>
  import("@/hosts/editor/HostDefaultsPage").then((m) => m.HostDefaultsPage),
);
const SettingsTabType = lazyPart(() =>
  import("@/settings/SettingsTab").then((m) => m.SettingsTabType),
);

/**
 * The shell's tabs and slots, registered under the old Classic Layout plugin
 * id so saved rows and old apps keep finding them. The UI itself lives in
 * shell, sidebar and hosts.
 */
export function activate(app: TermixApp): void {
  carryOverLayoutStorage();
  setReportOpener(app);
  // Plugin buttons fill the tab bar's height ("bar" is new in Termix 26.11.2).
  app.declareActionSlot({
    id: "tabbar.actions",
    accepts: ["component"],
    fit: "bar" as "inline",
  });
  // Plain values per host row; components only from plugins not moved yet.
  app.declareActionSlot({
    id: "dashboard.hostRow",
    accepts: ["data", "component"],
    shapes: ["bars", "stat", "text"],
    rows: "host",
    fit: "inline",
  });
  // A view next to the dashboard (the homepage) takes the whole page.
  app.declareActionSlot({
    id: "credentials.badges",
    accepts: ["data"],
    shapes: ["badge", "text"],
    rows: "credential",
  });
  app.declareActionSlot({
    id: "dashboard.hostRowBadge",
    accepts: ["data", "component"],
    shapes: ["badge"],
    rows: "host",
    fit: "inline",
  });
  app.registerTab("quick-connect", QuickConnectPage, {
    icon: ZapIcon,
    singleton: true,
    hostless: true,
    titleKey: "nav.quickConnect",
  });
  app.declareActionSlot({
    id: "host-page.tiles",
    accepts: ["component"],
    fit: "fill",
  });
  app.registerTab("hosts", HostsPage, {
    icon: ServerIcon,
    singleton: true,
    hostless: true,
    titleKey: "frame.allHosts",
  });
  app.registerTab("credentials", CredentialsPage, {
    icon: KeyIcon,
    singleton: true,
    hostless: true,
    titleKey: "nav.credentials",
  });
  app.registerTab("connections", ConnectionsPage, {
    icon: PlugIcon,
    singleton: true,
    hostless: true,
    titleKey: "nav.connections",
  });
  app.registerTab("host-overview", HostOverview, {
    icon: DashboardIcon,
    titleKey: "frame.overview",
    requiresHost: true,
    reuseByHost: true,
    persistent: true,
  });
  app.registerTab("dashboard", DashboardTabType, {
    icon: DashboardIcon,
    titleKey: "tab.dashboard",
    singleton: true,
    hostless: true,
  });
  app.registerTab("host-edit", HostEditPage, {
    icon: PencilIcon,
    titleKey: "hostEditor.tabTitle",
    requiresHost: true,
    reuseByHost: true,
  });
  app.registerTab("add-host", AddHostPage, {
    icon: PlusIcon,
    singleton: true,
    hostless: true,
    titleKey: "hostEditor.addTitle",
  });
  app.registerTab("host-defaults", HostDefaultsPage, {
    icon: GearIcon,
    singleton: true,
    hostless: true,
    titleKey: "hostEditor.defaultsTitle",
  });
  app.registerTab("host-manager", RetiredManageTab, {
    icon: ServerIcon,
    titleKey: "tab.manage",
    singleton: true,
    hostless: true,
  });
  app.registerTab("settings", SettingsTabType, {
    icon: GearIcon,
    titleKey: "tab.settings",
    singleton: true,
  });

  app.registerComponent("classic-layout.hostTree", HostTreeComponent);
  app.registerComponent("classic-layout.dashboard", DashboardComponent);
}
