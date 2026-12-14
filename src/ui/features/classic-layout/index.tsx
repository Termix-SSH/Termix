import {
  LayoutDashboard,
  LayoutTemplate,
  Rows3,
  Palette,
  Settings,
} from "lucide-react";
import {
  QuickConnectPage,
  ConnectionsPage,
} from "@/shell/frame/ConnectionPages";
import { CredentialsPage } from "@/credential/CredentialsPage";
import { HostOverview } from "@/hosts/HostOverview";
import { HostsPage } from "@/hosts/HostsPage";
import type { TermixApp } from "@/app-api";
import { DashboardComponent, HostTreeComponent } from "./components";
import { PresetStep } from "./onboarding/PresetStep";
import { AppearanceStep } from "./onboarding/AppearanceStep";
import { HostRowsStep, hostPageAvailable } from "./onboarding/HostRowsStep";
import { DashboardTabType, RetiredManageTab, SettingsTabType } from "./tabs";
import { AddHostPage } from "@/hosts/editor/AddHostPage";
import { HostEditPage } from "@/hosts/editor/HostEditPage";
import { HostDefaultsPage } from "@/hosts/editor/HostDefaultsPage";
import { setReportOpener } from "./report-bug";
import { carryOverLayoutStorage } from "./retired-layout-storage";

/**
 * The shell's tabs, slots and onboarding steps. This folder is the old Classic
 * Layout plugin moved as is; it is a holding place until the shell is
 * rebuilt, and ShellLayout draws its ClassicLayout directly.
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
    singleton: true,
    hostless: true,
    titleKey: "frame.allHosts",
  });
  app.registerTab("credentials", CredentialsPage, {
    singleton: true,
    hostless: true,
    titleKey: "nav.credentials",
  });
  app.registerTab("connections", ConnectionsPage, {
    singleton: true,
    hostless: true,
    titleKey: "nav.connections",
  });
  app.registerTab("host-overview", HostOverview, {
    titleKey: "frame.overview",
    requiresHost: true,
    reuseByHost: true,
    persistent: true,
  });
  app.registerTab("dashboard", DashboardTabType, {
    icon: LayoutDashboard,
    titleKey: "tab.dashboard",
    singleton: true,
    hostless: true,
  });
  app.registerTab("host-edit", HostEditPage, {
    titleKey: "hostEditor.tabTitle",
    requiresHost: true,
    reuseByHost: true,
  });
  app.registerTab("add-host", AddHostPage, {
    singleton: true,
    hostless: true,
    titleKey: "hostEditor.addTitle",
  });
  app.registerTab("host-defaults", HostDefaultsPage, {
    singleton: true,
    hostless: true,
    titleKey: "hostEditor.defaultsTitle",
  });
  app.registerTab("host-manager", RetiredManageTab, {
    titleKey: "tab.manage",
    singleton: true,
    hostless: true,
  });
  app.registerTab("settings", SettingsTabType, {
    icon: Settings,
    titleKey: "tab.settings",
    singleton: true,
  });

  // Positions 30 and 40 are where core's own steps sat, and they replace
  // those, so people who already went through them are not asked again.
  app.registerOnboardingStep({
    id: "preset",
    titleKey: "onboarding.presetTitle",
    icon: LayoutTemplate,
    component: PresetStep,
    position: 30,
    replaces: ["preset"],
  });
  app.registerOnboardingStep({
    id: "appearance",
    titleKey: "onboarding.appearanceTitle",
    icon: Palette,
    component: AppearanceStep,
    position: 40,
    replaces: ["appearance"],
  });
  // Only once a plugin offers a host page, so existing users see it then.
  app.registerOnboardingStep({
    id: "host-rows",
    titleKey: "onboarding.hostRows.title",
    icon: Rows3,
    component: HostRowsStep,
    position: 35,
    when: () => hostPageAvailable(),
  });

  app.registerComponent("classic-layout.hostTree", HostTreeComponent);
  app.registerComponent("classic-layout.dashboard", DashboardComponent);
}
